//! Notificaciones: port de electron/windows-notifications.cjs y de normalize() de
//! electron/notifications.cjs. El servidor de la red local está en remote.rs.
//!
//! Lee el centro de notificaciones de Windows (módulo "notifications" del helper) y avisa a la UI:
//!   dock:notification           -> llega una nueva (con windowsIds y appId)
//!   dock:notification-removed   -> desapareció de Windows
//!   dock:notification-ids       -> ids presentes en Windows al (re)arrancar el helper
//!   dock:app-icon               -> logo nuevo de una app
//!   dock:notifications-status   -> "starting" | "ready" | "denied" | "error" | "missing"

use crate::helper::Helper;
use crate::paths;
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const DOCK: &str = "dock";
const VARIANTS: [&str; 5] = ["default", "success", "info", "warning", "danger"];
const MAX_ID_DIGITS: usize = 10; // ids de Windows: uint32
const MAX_APP_ID: usize = 260;
const MAX_ICON: usize = 400_000; // data URL de un logo de 64 px
const MAX_ICONS: usize = 200;
const MAX_REMOVE: usize = 100;
const ICONS_SAVE_DELAY: Duration = Duration::from_secs(1);

// --- normalize ---------------------------------------------------------------------------------

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn trimmed(v: &Value, max: usize) -> String {
    v.as_str().map(|s| s.trim().chars().take(max).collect()).unwrap_or_default()
}

/// Valida y normaliza lo que llega desde fuera (Windows, la red o el atajo de prueba)
pub fn normalize(raw: &Value, default_source: &str, origin: &str) -> Option<Value> {
    if !raw.is_object() {
        return None;
    }
    let title = trimmed(&raw["title"], 80);
    let message = trimmed(&raw["message"], 300);
    if title.is_empty() && message.is_empty() {
        return None;
    }
    let source = trimmed(&raw["source"], 40);
    let variant = raw["variant"].as_str().filter(|v| VARIANTS.contains(v)).unwrap_or("default");

    Some(json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "variant": variant,
        "title": if title.is_empty() { "Nueva notificación".to_owned() } else { title },
        "source": if source.is_empty() { default_source.to_owned() } else { source },
        "message": message,
        "receivedAt": now_ms(),
        "origin": origin,
    }))
}

pub fn push(app: &AppHandle, notification: &Value) {
    let _ = app.emit_to(DOCK, "dock:notification", notification);
}

// --- Validación de lo que llega del helper -------------------------------------------------------

/// Id de Windows (uint32 como texto). JS acepta también un número: `/^\d{1,10}$/.test(123)`
fn windows_id(v: &Value) -> Option<String> {
    let id = match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.as_u64()?.to_string(),
        _ => return None,
    };
    (!id.is_empty() && id.len() <= MAX_ID_DIGITS && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

/// AppUserModelId: sin caracteres de control ni "<>|
pub fn clean_app_id(v: &Value) -> Option<String> {
    let id = v.as_str()?;
    let ok = !id.is_empty()
        && id.encode_utf16().count() <= MAX_APP_ID
        && !id.chars().any(|c| (c as u32) < 0x20 || matches!(c, '"' | '<' | '>' | '|'));
    ok.then(|| id.to_owned())
}

fn valid_icon(icon: &str) -> bool {
    icon.starts_with("data:image/") && icon.len() <= MAX_ICON
}

// --- Caché de iconos ---------------------------------------------------------------------------

/// Logos de las apps que han enviado notificaciones, por AppUserModelId. Se guardan en disco
/// para tener iconos en el historial nada más arrancar.
struct IconCache {
    path: PathBuf,
    icons: Mutex<Map<String, Value>>, // en orden de llegada (serde_json con preserve_order)
    dirty: Arc<AtomicBool>,
}

impl IconCache {
    fn open(app_data: &Path) -> Arc<Self> {
        let path = paths::data_file(app_data, "dock-app-icons.json");
        let icons = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
            .map(|saved| {
                saved
                    .into_iter()
                    .filter(|(id, icon)| {
                        clean_app_id(&Value::String(id.clone())).is_some()
                            && icon.as_str().is_some_and(|s| s.starts_with("data:image/"))
                    })
                    .collect()
            })
            .unwrap_or_default();

        let cache = Arc::new(Self { path, icons: Mutex::new(icons), dirty: Arc::new(AtomicBool::new(false)) });

        let saver = Arc::clone(&cache);
        std::thread::spawn(move || loop {
            std::thread::sleep(ICONS_SAVE_DELAY);
            if saver.dirty.swap(false, Ordering::AcqRel) {
                let json = serde_json::to_string(&*saver.icons.lock().unwrap()).unwrap_or_default();
                if let Err(err) = paths::write_atomic(&saver.path, &json) {
                    eprintln!("[notificaciones] no se pudieron guardar los iconos: {err}");
                }
            }
        });
        cache
    }

    fn all(&self) -> Value {
        Value::Object(self.icons.lock().unwrap().clone())
    }

    fn ids(&self) -> Vec<String> {
        self.icons.lock().unwrap().keys().cloned().collect()
    }

    /// true si el icono es nuevo o cambió
    fn set(&self, id: &str, icon: &str) -> bool {
        let mut icons = self.icons.lock().unwrap();
        if icons.get(id).and_then(Value::as_str) == Some(icon) {
            return false;
        }
        if !icons.contains_key(id) && icons.len() >= MAX_ICONS {
            if let Some(oldest) = icons.keys().next().cloned() {
                icons.shift_remove(&oldest);
            }
        }
        icons.insert(id.to_owned(), Value::String(icon.to_owned()));
        self.dirty.store(true, Ordering::Release);
        true
    }
}

// --- Notificaciones de Windows -------------------------------------------------------------------

struct State {
    status: &'static str,
    /// Ids presentes en Windows; None hasta que el helper hace su primer escaneo
    ids: Option<HashSet<String>>,
    /// Apps vistas: las únicas que se pueden abrir desde el dock
    known_apps: HashSet<String>,
}

pub struct WindowsNotifications {
    helper: Arc<Helper>,
    icons: Arc<IconCache>,
    state: Mutex<State>,
}

/// Se suscribe al módulo "notifications" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(app: AppHandle, helper: &Arc<Helper>, app_data: &Path) -> Arc<WindowsNotifications> {
    let icons = IconCache::open(app_data);
    let state = State {
        status: if helper.available() { "starting" } else { "missing" },
        ids: None,
        known_apps: icons.ids().into_iter().collect(),
    };
    let module = Arc::new(WindowsNotifications { helper: Arc::clone(helper), icons, state: Mutex::new(state) });

    let m = Arc::clone(&module);
    helper.on("notifications", move |msg| m.handle(&app, msg));
    module
}

impl WindowsNotifications {
    fn handle(&self, app: &AppHandle, msg: &Value) {
        let emit = |event: &str, payload: Value| {
            let _ = app.emit_to(DOCK, event, payload);
        };
        let mut st = self.state.lock().unwrap();

        match msg["type"].as_str() {
            Some("status") => {
                let status = match msg["status"].as_str() {
                    Some("denied") => "denied",
                    Some("error") => "error",
                    Some("ready") => "ready",
                    _ => return,
                };
                st.status = status;
                emit("dock:notifications-status", json!(status));
            }
            Some("snapshot") => {
                let Some(list) = msg["ids"].as_array() else { return };
                let ids: HashSet<String> = list.iter().filter_map(windows_id).collect();
                emit("dock:notification-ids", json!(ids.iter().collect::<Vec<_>>()));
                st.ids = Some(ids);
            }
            Some("removed") => {
                let Some(id) = windows_id(&msg["id"]) else { return };
                if let Some(ids) = st.ids.as_mut() {
                    ids.remove(&id);
                }
                emit("dock:notification-removed", json!(id));
            }
            Some("icon") => {
                let Some(app_id) = clean_app_id(&msg["appId"]) else { return };
                let Some(icon) = msg["icon"].as_str().filter(|i| valid_icon(i)) else { return };
                st.known_apps.insert(app_id.clone());
                if self.icons.set(&app_id, icon) {
                    emit("dock:app-icon", json!({ "appId": app_id, "icon": icon }));
                }
            }
            Some("notification") => {
                let raw = json!({
                    "title": msg["title"], "message": msg["message"], "source": msg["app"], "variant": msg["variant"],
                });
                let Some(mut notification) = normalize(&raw, "Windows", "windows") else { return };
                if let Some(id) = windows_id(&msg["id"]) {
                    if let Some(ids) = st.ids.as_mut() {
                        ids.insert(id.clone());
                    }
                    notification["windowsIds"] = json!([id]);
                }
                if let Some(app_id) = clean_app_id(&msg["appId"]) {
                    st.known_apps.insert(app_id.clone());
                    notification["appId"] = json!(app_id);
                }
                drop(st);
                push(app, &notification);
            }
            _ => {}
        }
    }

    /// Lo que pide la UI al arrancar: estado, ids presentes en Windows e iconos
    pub fn info(&self) -> Value {
        let st = self.state.lock().unwrap();
        json!({
            "status": st.status,
            "windowsIds": st.ids.as_ref().map(|ids| ids.iter().collect::<Vec<_>>()),
            "icons": self.icons.all(),
        })
    }

    /// Quita notificaciones del centro de Windows (sincronización del descarte)
    pub fn remove(&self, ids: &[Value]) {
        for id in ids.iter().take(MAX_REMOVE).filter_map(windows_id) {
            self.helper.send("notifications", &format!("remove {id}"));
        }
    }

    pub fn is_known_app(&self, app_id: &str) -> bool {
        self.state.lock().unwrap().known_apps.contains(app_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_rules() {
        assert!(normalize(&json!(null), "Sistema", "local").is_none());
        assert!(normalize(&json!({ "title": "  ", "message": "" }), "Sistema", "local").is_none());

        let n = normalize(&json!({ "message": " hola ", "variant": "rara" }), "Sistema", "local").unwrap();
        assert_eq!(n["title"], "Nueva notificación");
        assert_eq!(n["message"], "hola");
        assert_eq!(n["source"], "Sistema");
        assert_eq!(n["variant"], "default");
        assert_eq!(n["origin"], "local");
        assert_eq!(n["id"].as_str().unwrap().len(), 36);

        let n = normalize(&json!({ "title": "t".repeat(100), "source": "WhatsApp", "variant": "danger" }), "Windows", "windows").unwrap();
        assert_eq!(n["title"].as_str().unwrap().chars().count(), 80);
        assert_eq!(n["source"], "WhatsApp");
        assert_eq!(n["variant"], "danger");
    }

    #[test]
    fn ids_and_app_ids() {
        assert_eq!(windows_id(&json!("123")), Some("123".into()));
        assert_eq!(windows_id(&json!(4294967295u64)), Some("4294967295".into()));
        for bad in [json!(""), json!("12345678901"), json!("12a"), json!("-1"), json!("١٢"), json!(null), json!(-1)] {
            assert_eq!(windows_id(&bad), None, "{bad}");
        }

        assert!(clean_app_id(&json!("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App")).is_some());
        for bad in [json!(""), json!("a\"b"), json!("a<b"), json!("a|b"), json!("a\nb"), json!("x".repeat(261)), json!(5)] {
            assert!(clean_app_id(&bad).is_none(), "{bad}");
        }
    }
}
