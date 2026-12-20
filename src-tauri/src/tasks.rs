//! Tâches longues (installations, analyses…) : progression envoyée à l'interface (8 fois par seconde au plus),
//! annulation, historique des 25 dernières.
use anyhow::Result;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

use crate::util::{bus, cancelled, err_msg, is_cancelled, now_ms};

const HISTORY: usize = 25;

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub id: String,
    pub title: String,
    pub progress: f64,
    pub status: String,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<String>,
    pub cancellable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<u64>,
}

pub struct Task {
    info: Mutex<TaskInfo>,
    token: CancellationToken,
    last_emit: Mutex<u64>,
    pending: Mutex<bool>,
}

static TASKS: LazyLock<Mutex<HashMap<String, Arc<Task>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Default, Clone)]
pub struct TaskOpts {
    pub instance_id: Option<String>,
    pub cancellable: Option<bool>,
}

/// Changement de progression (champs laissés à None : inchangés).
#[derive(Default)]
pub struct Update {
    pub progress: Option<f64>,
    pub detail: Option<String>,
    pub title: Option<String>,
    pub speed: Option<Option<f64>>,
}

impl Task {
    pub fn new(title: &str, opts: TaskOpts) -> Arc<Task> {
        let info = TaskInfo {
            id: uuid::Uuid::new_v4().to_string(),
            title: title.to_string(),
            progress: -1.0,
            status: "running".into(),
            started_at: now_ms(),
            instance_id: opts.instance_id,
            cancellable: opts.cancellable.unwrap_or(true),
            ..Default::default()
        };
        let t = Arc::new(Task { info: Mutex::new(info.clone()), token: CancellationToken::new(), last_emit: Mutex::new(0), pending: Mutex::new(false) });
        TASKS.lock().unwrap().insert(info.id.clone(), t.clone());
        t.emit(true);
        t
    }

    pub fn id(&self) -> String {
        self.info.lock().unwrap().id.clone()
    }

    pub fn token(&self) -> &CancellationToken {
        &self.token
    }

    pub fn is_cancelled(&self) -> bool {
        self.token.is_cancelled()
    }

    /// Erreur « annulée » si le joueur a annulé.
    pub fn check(&self) -> Result<()> {
        if self.token.is_cancelled() {
            return Err(cancelled());
        }
        Ok(())
    }

    pub fn update(self: &Arc<Self>, u: Update) {
        {
            let mut i = self.info.lock().unwrap();
            if let Some(p) = u.progress {
                i.progress = p;
            }
            if let Some(d) = u.detail {
                i.detail = Some(d);
            }
            if let Some(t) = u.title {
                i.title = t;
            }
            if let Some(s) = u.speed {
                i.speed = s;
            }
        }
        self.emit(false);
    }

    pub fn detail(self: &Arc<Self>, d: impl Into<String>) {
        self.update(Update { detail: Some(d.into()), ..Default::default() });
    }

    pub fn progress(self: &Arc<Self>, p: f64, d: impl Into<String>) {
        self.update(Update { progress: Some(p), detail: Some(d.into()), ..Default::default() });
    }

    pub fn info(&self) -> TaskInfo {
        self.info.lock().unwrap().clone()
    }

    fn send(&self) {
        let v = serde_json::to_value(self.info()).unwrap_or(Value::Null);
        bus::emit("task", v);
    }

    /// Les mises à jour sont regroupées (~8/s) pour ne pas saturer l'interface.
    fn emit(self: &Arc<Self>, force: bool) {
        let now = now_ms();
        let mut last = self.last_emit.lock().unwrap();
        if force || now.saturating_sub(*last) > 120 {
            *last = now;
            drop(last);
            self.send();
            return;
        }
        drop(last);
        let mut pending = self.pending.lock().unwrap();
        if !*pending {
            *pending = true;
            let me = self.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                *me.pending.lock().unwrap() = false;
                *me.last_emit.lock().unwrap() = now_ms();
                me.send();
            });
        }
    }

    pub fn finish(self: &Arc<Self>, status: &str, error: Option<String>) {
        {
            let mut i = self.info.lock().unwrap();
            if i.status != "running" {
                return;
            }
            i.status = status.into();
            i.error = error;
            i.ended_at = Some(now_ms());
            if status == "done" {
                i.progress = 1.0;
            }
            i.speed = None;
        }
        self.emit(true);
        prune();
    }

    pub fn cancel(&self) {
        self.token.cancel();
    }
}

fn prune() {
    let mut all = TASKS.lock().unwrap();
    let mut done: Vec<(String, u64)> = all.values().map(|t| t.info()).filter(|i| i.status != "running").map(|i| (i.id, i.ended_at.unwrap_or(0))).collect();
    if done.len() > HISTORY {
        done.sort_by_key(|d| d.1);
        let n = done.len() - HISTORY;
        for (id, _) in done.into_iter().take(n) {
            all.remove(&id);
        }
    }
}

/// Exécute une tâche suivie par l'interface (terminée, annulée ou en erreur).
pub async fn run_task<T, F, Fut>(title: &str, opts: TaskOpts, f: F) -> Result<T>
where
    F: FnOnce(Arc<Task>) -> Fut,
    Fut: Future<Output = Result<T>>,
{
    let task = Task::new(title, opts);
    match f(task.clone()).await {
        Ok(v) => {
            task.finish("done", None);
            Ok(v)
        }
        Err(e) => {
            if is_cancelled(&e) || task.is_cancelled() {
                task.finish("cancelled", None);
                return Err(cancelled());
            }
            task.finish("error", Some(err_msg(&e)));
            Err(e)
        }
    }
}

pub fn list_tasks() -> Vec<TaskInfo> {
    let mut v: Vec<TaskInfo> = TASKS.lock().unwrap().values().map(|t| t.info()).collect();
    v.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    v
}

pub fn cancel_task(id: &str) {
    if let Some(t) = TASKS.lock().unwrap().get(id) {
        t.cancel();
    }
}

pub fn clear_finished_tasks() {
    TASKS.lock().unwrap().retain(|_, t| t.info().status == "running");
    bus::emit("tasks-cleared", Value::Null);
}

/// Tâche en cours pour une instance (pour éviter deux installations simultanées).
pub fn running_for(instance_id: &str) -> bool {
    TASKS.lock().unwrap().values().any(|t| {
        let i = t.info();
        i.status == "running" && i.instance_id.as_deref() == Some(instance_id)
    })
}
