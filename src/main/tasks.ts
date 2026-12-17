import crypto from 'node:crypto';
import type { TaskInfo } from '../shared/types';
import { bus, CancelledError, errMsg } from './util';

const tasks = new Map<string, Task>();
const HISTORY = 25;

export class Task {
  info: TaskInfo;
  controller = new AbortController();
  private lastEmit = 0;
  private pending: NodeJS.Timeout | null = null;

  constructor(title: string, opts: { instanceId?: string; cancellable?: boolean } = {}) {
    this.info = {
      id: crypto.randomUUID(),
      title,
      progress: -1,
      status: 'running',
      startedAt: Date.now(),
      instanceId: opts.instanceId,
      cancellable: opts.cancellable ?? true,
    };
    tasks.set(this.info.id, this);
    this.emit(true);
  }

  get signal() {
    return this.controller.signal;
  }

  check() {
    if (this.signal.aborted) throw new CancelledError();
  }

  update(p: Partial<Pick<TaskInfo, 'progress' | 'detail' | 'title' | 'speed'>>) {
    Object.assign(this.info, p);
    this.emit();
  }

  /** Les mises à jour sont regroupées (~8/s) pour ne pas saturer l'IPC. */
  private emit(force = false) {
    const now = Date.now();
    if (force || now - this.lastEmit > 120) {
      if (this.pending) {
        clearTimeout(this.pending);
        this.pending = null;
      }
      this.lastEmit = now;
      bus.emit('task', { ...this.info });
    } else if (!this.pending) {
      this.pending = setTimeout(() => {
        this.pending = null;
        this.lastEmit = Date.now();
        bus.emit('task', { ...this.info });
      }, 120);
    }
  }

  finish(status: TaskInfo['status'], error?: string) {
    if (this.info.status !== 'running') return;
    this.info.status = status;
    this.info.error = error;
    this.info.endedAt = Date.now();
    if (status === 'done') this.info.progress = 1;
    this.info.speed = undefined;
    this.emit(true);
    prune();
  }

  cancel() {
    this.controller.abort(new CancelledError());
  }
}

function prune() {
  const done = [...tasks.values()].filter((t) => t.info.status !== 'running');
  if (done.length > HISTORY) {
    done
      .sort((a, b) => (a.info.endedAt || 0) - (b.info.endedAt || 0))
      .slice(0, done.length - HISTORY)
      .forEach((t) => tasks.delete(t.info.id));
  }
}

export async function runTask<T>(
  title: string,
  opts: { instanceId?: string; cancellable?: boolean },
  fn: (task: Task) => Promise<T>,
): Promise<T> {
  const task = new Task(title, opts);
  try {
    const r = await fn(task);
    task.finish('done');
    return r;
  } catch (e) {
    if (e instanceof CancelledError || task.signal.aborted) {
      task.finish('cancelled');
      throw new CancelledError();
    }
    task.finish('error', errMsg(e));
    throw e;
  }
}

export function listTasks(): TaskInfo[] {
  return [...tasks.values()].map((t) => ({ ...t.info })).sort((a, b) => b.startedAt - a.startedAt);
}

export function cancelTask(id: string) {
  tasks.get(id)?.cancel();
}

export function clearFinishedTasks() {
  for (const [id, t] of tasks) if (t.info.status !== 'running') tasks.delete(id);
  bus.emit('tasks-cleared');
}
