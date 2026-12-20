// Pas de console à côté de la fenêtre dans l'application distribuée.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    lithavo_lib::run()
}
