//! Serveur sur lequel se trouve chaque partie en cours, lu dans le journal du jeu : toutes les versions de Minecraft y
//! écrivent « Connecting to <adresse>, <port> ». Sert aux amis (« sur quel serveur ») et aux statistiques.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::util::bus;

#[derive(Default)]
struct Game {
    server: String,
    first: String,
}

static GAMES: LazyLock<Mutex<HashMap<String, Game>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static CONNECT: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^Connecting to ([^\s,]+), (\d{1,5})\.?$").unwrap());
static LEFT: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^(?:Client disconnected with reason|Starting integrated minecraft server|Connection (?:lost|refused)|Couldn't connect to server)").unwrap());
static PRIVATE: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^(?:localhost|.*\.(?:local|lan|home|internal)|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(?:1[6-9]|2\d|3[01])\..*|0\.0\.0\.0|\[.*|.*:.*)$").unwrap()
});

/// « exemple.fr » ou « exemple.fr:25570 » (port habituel omis).
pub fn server_label(host: &str, port: u32) -> String {
    if port == 25565 {
        host.to_string()
    } else {
        format!("{host}:{port}")
    }
}

/// Adresse que personne d'autre ne peut rejoindre (ce PC, réseau local) : jamais montrée aux amis.
pub fn is_private_address(address: &str) -> bool {
    let host = regex::Regex::new(r":\d+$").unwrap().replace(address, "").to_lowercase();
    PRIVATE.is_match(&host) || !host.contains('.')
}

fn set(id: &str, server: String) {
    {
        let mut g = GAMES.lock().unwrap();
        let Some(game) = g.get_mut(id) else { return };
        if game.server == server {
            return;
        }
        game.server = server.clone();
        if !server.is_empty() && game.first.is_empty() {
            game.first = server.clone();
        }
    }
    bus::emit("game-server", json!({ "instanceId": id, "server": server }));
}

/// Écoute le jeu : à appeler une fois au démarrage.
pub fn init() {
    bus::on("game-state", |g: &Value| {
        // le résultat est gardé jusqu'à la partie suivante : les statistiques le lisent à la fermeture du jeu
        if crate::util::truthy(&g["running"]) {
            GAMES.lock().unwrap().insert(crate::util::vstr(&g["instanceId"]), Game::default());
        }
    });
    bus::on("game-log", |v: &Value| {
        let id = crate::util::vstr(&v["instanceId"]);
        for l in v["lines"].as_array().into_iter().flatten() {
            let text = l["text"].as_str().unwrap_or("");
            if let Some(m) = CONNECT.captures(text.trim()) {
                set(&id, server_label(m[1].trim_end_matches('.'), m[2].parse().unwrap_or(25565)));
            } else if LEFT.is_match(text) {
                set(&id, String::new());
            }
        }
    });
    // retour à l'écran titre (signalé par l'agent Java) : la partie n'est plus sur un serveur
    bus::on("agent", |v: &Value| {
        if v["stats"]["screen"] == "title" {
            set(&crate::util::vstr(&v["instanceId"]), String::new());
        }
    });
}

/// Serveur de la partie en cours ; vide en solo ou dans les menus.
pub fn current_server(id: &str) -> String {
    GAMES.lock().unwrap().get(id).map(|g| g.server.clone()).unwrap_or_default()
}

/// Premier serveur rejoint pendant la dernière partie.
pub fn visited_server(id: &str) -> Option<String> {
    GAMES.lock().unwrap().get(id).map(|g| g.first.clone()).filter(|s| !s.is_empty())
}
