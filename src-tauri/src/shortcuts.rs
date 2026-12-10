//! Atajos globales del dock, configurables desde la UI: port de electron/shortcuts.cjs.
//!
//! Funcionan aunque otra app tenga el foco: al pulsarlos se llama a `on_action(acción)` (lib.rs
//! le da el foco al dock, para que Escape funcione, y avisa a la UI con "dock:shortcut").
//! El estado de cada acción es "ok" | "taken" (otra app ya lo usa) | "invalid" | "duplicate"
//! (repetido en otra acción). La notificación de prueba (Ctrl+Alt+Mayús+N) va aparte.

use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::str::FromStr;
use std::sync::{Arc, LazyLock, Mutex};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Acciones que la UI puede asociar a un atajo global (ver src/lib/shortcuts.ts)
const ACTIONS: [&str; 13] = [
    "keyboard", "notifications", "player", "launcher", "productivity", "weather", "calendar", "clock", "settings", "dnd",
    "timer", "clipboard", "palette",
];

/// Formato de acelerador de Electron ("CommandOrControl+Alt+D"): solo lo que la UI sabe generar.
/// Hasta 8 letras para la tecla ("PageDown")
static ACCELERATOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:(?:CommandOrControl|Alt|Shift|Super)\+){1,4}[A-Za-z0-9]{1,8}$").unwrap());

type OnAction = Arc<dyn Fn(&AppHandle, &str) + Send + Sync>;

#[derive(Default)]
struct State {
    /// acción -> acelerador, en el orden en que llegaron (el primero se queda el atajo repetido)
    map: Vec<(String, Option<String>)>,
    /// Solo los del dock
    registered: Vec<Shortcut>,
    /// Mientras la UI graba un atajo nuevo
    suspended: bool,
}

pub struct Shortcuts {
    state: Mutex<State>,
    on_action: OnAction,
}

/// Lo que llega de la UI -> lista válida (acciones conocidas; aceleradores mal formados, a null)
fn sanitize(next: &Value) -> Vec<(String, Option<String>)> {
    let Some(object) = next.as_object() else { return Vec::new() };
    object
        .iter()
        .filter(|(action, _)| ACTIONS.contains(&action.as_str()))
        .map(|(action, accelerator)| {
            let accelerator = accelerator.as_str().filter(|a| ACCELERATOR.is_match(a)).map(String::from);
            (action.clone(), accelerator)
        })
        .collect()
}

impl Shortcuts {
    pub fn new(on_action: impl Fn(&AppHandle, &str) + Send + Sync + 'static) -> Self {
        Self { state: Mutex::default(), on_action: Arc::new(on_action) }
    }

    /// Cambia los atajos; devuelve el estado de cada acción
    pub fn set(&self, app: &AppHandle, next: &Value) -> Value {
        let mut state = self.state.lock().unwrap();
        state.map = sanitize(next);
        self.apply(app, &mut state)
    }

    /// Al grabar un atajo hay que soltar los registrados: si no, pulsar uno que ya existe lo
    /// ejecutaría en vez de llegar a la UI
    pub fn suspend(&self, app: &AppHandle, suspended: bool) -> Value {
        let mut state = self.state.lock().unwrap();
        state.suspended = suspended;
        self.apply(app, &mut state)
    }

    fn apply(&self, app: &AppHandle, state: &mut State) -> Value {
        let manager = app.global_shortcut();
        for shortcut in state.registered.drain(..) {
            let _ = manager.unregister(shortcut);
        }

        let mut status = Map::new();
        if state.suspended {
            return Value::Object(status);
        }

        // Por combinación de teclas, no por texto: "Alt+CommandOrControl+D" repite "CommandOrControl+Alt+D"
        let mut used = HashSet::new();
        for (action, accelerator) in &state.map {
            let Some(accelerator) = accelerator else { continue };
            let Ok(shortcut) = Shortcut::from_str(accelerator) else {
                status.insert(action.clone(), "invalid".into());
                continue;
            };
            if !used.insert(shortcut.id()) {
                status.insert(action.clone(), "duplicate".into());
                continue;
            }

            let on_action = Arc::clone(&self.on_action);
            let name = action.clone();
            let result = manager.on_shortcut(shortcut, move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    on_action(app, &name);
                }
            });
            // Windows no deja registrarlo: otra app (o la notificación de prueba) ya lo tiene
            let ok = result.is_ok();
            if ok {
                state.registered.push(shortcut);
            }
            status.insert(action.clone(), if ok { "ok" } else { "taken" }.into());
        }
        Value::Object(status)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitize_rules() {
        let list = sanitize(&json!({
            "keyboard": "CommandOrControl+Alt+D",
            "player": "Alt+Shift+PageDown",
            "inventada": "CommandOrControl+Alt+X",
            "palette": "CommandOrControl+Alt+Space",
            "clock": "D",               // sin modificador
            "weather": "Ctrl+Alt+D",    // no es el formato de Electron
            "timer": "Alt+F12; rm -rf", // basura
            "dnd": null,
        }));
        let get = |action: &str| list.iter().find(|(a, _)| a == action).map(|(_, acc)| acc.clone());
        assert_eq!(get("keyboard"), Some(Some("CommandOrControl+Alt+D".into())));
        assert_eq!(get("player"), Some(Some("Alt+Shift+PageDown".into())));
        assert_eq!(get("palette"), Some(Some("CommandOrControl+Alt+Space".into())));
        assert_eq!(get("inventada"), None);
        for action in ["clock", "weather", "timer", "dnd"] {
            assert_eq!(get(action), Some(None), "{action}");
        }
        // Se conserva el orden en que llegaron
        let order: Vec<&str> = list.iter().map(|(a, _)| a.as_str()).collect();
        assert_eq!(order, ["keyboard", "player", "palette", "clock", "weather", "timer", "dnd"]);
        assert!(sanitize(&json!("no es un objeto")).is_empty());
    }

    /// Todo lo que la UI sabe grabar (keyName en src/lib/shortcuts.ts) lo entiende el plugin
    #[test]
    fn every_recordable_key_parses() {
        let mut keys: Vec<String> = ('A'..='Z').chain('0'..='9').map(String::from).collect();
        keys.extend((1..=24).map(|n| format!("F{n}")));
        keys.extend(
            ["Space", "Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown", "Insert", "Delete"].map(String::from),
        );
        for key in keys {
            for mods in ["CommandOrControl+Alt", "Alt+Shift", "CommandOrControl+Alt+Shift+Super", "Super"] {
                let accelerator = format!("{mods}+{key}");
                assert!(ACCELERATOR.is_match(&accelerator), "{accelerator}");
                assert!(Shortcut::from_str(&accelerator).is_ok(), "{accelerator}");
            }
        }
        // El orden de los modificadores no cambia la combinación
        let a = Shortcut::from_str("CommandOrControl+Alt+D").unwrap();
        let b = Shortcut::from_str("Alt+CommandOrControl+D").unwrap();
        assert_eq!(a.id(), b.id());
    }
}
