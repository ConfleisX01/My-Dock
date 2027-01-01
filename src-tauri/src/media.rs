//! Lo que se reproduce en Windows, volumen, salida de audio, privacidad y monitor del sistema,
//! sobre el módulo "media" del helper.
//!
//! Todo lo que llega del helper se valida antes de enviarlo a la UI, y a la inversa: al helper
//! solo se le escriben órdenes de una lista blanca.

use crate::apps::Apps;
use crate::helper::Helper;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, EventTarget};

const DOCK: &str = "dock";
/// La barra superior (en la ventana del escritorio) también enseña la música, el volumen, la
/// privacidad y el monitor del sistema
const DESK: &str = crate::desk::LABEL;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

const COMMANDS: [&str; 5] = ["toggle", "next", "previous", "volume-get", "mute"];
// [0-9] y no \d: en Rust \d también acepta dígitos Unicode
static SEEK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^seek [0-9]{1,10}$").unwrap());
static VOLUME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(volume [+-][0-9]{1,3}|volume-set [0-9]{1,3})$").unwrap());
static STATS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^stats (0|[1-9][0-9]{2,4})$").unwrap());
// Mezclador: el id es el que da el helper a cada app (8 hex)
static SESSIONS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(sessions-get|session-volume [0-9a-f]{8} [0-9]{1,3}|session-mute [0-9a-f]{8})$").unwrap());
static SESSION_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-f]{8}$").unwrap());
const MAX_SESSIONS: usize = 40;

/// Una app del mezclador: lo que ve la UI y su ejecutable (solo para pedir el icono)
struct AudioSession {
    value: Value,
    exe: Option<String>,
}

#[derive(Default)]
struct State {
    last: Value,
    timeline: Value,
    privacy: Value,
    /// Se repite si el helper se reinicia, para que el monitor del sistema siga midiendo
    stats_command: Option<String>,
    /// Cada cuánto quiere el monitor del sistema cada ventana (ms, por su etiqueta; las que no lo
    /// usan no están). Se mide al ritmo de la que lo pide más seguido
    stats_wanted: HashMap<String, u32>,
    sessions: Vec<AudioSession>,
    /// Icono de cada ejecutable del mezclador (None: pedido y sin icono, o aún pendiente)
    icons: HashMap<String, Option<String>>,
}

pub struct Media {
    app: AppHandle,
    helper: Arc<Helper>,
    apps: Arc<Apps>,
    state: Mutex<State>,
}

/// Se suscribe al módulo "media" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(app: AppHandle, helper: &Arc<Helper>, apps: Arc<Apps>) -> Arc<Media> {
    let media = Arc::new(Media { app, helper: Arc::clone(helper), apps, state: Mutex::default() });
    let m = Arc::clone(&media);
    helper.on("media", move |msg| m.handle(msg));
    media
}

impl Media {
    fn handle(self: &Arc<Self>, msg: &Value) {
        let app = &self.app;
        let emit = |event: &str, payload: &Value| emit_views(app, event, payload);
        let mut st = self.state.lock().unwrap();

        match msg["type"].as_str() {
            Some("media") => {
                st.last = sanitize(&msg["state"]);
                if st.last.is_null() {
                    st.timeline = Value::Null;
                }
                emit("dock:media", &st.last);
            }
            Some("timeline") => {
                st.timeline = sanitize_timeline(&msg["timeline"]);
                emit("dock:media-timeline", &st.timeline);
            }
            // Respuesta a una orden del dock o cambio externo (teclas de volumen, Windows...)
            Some("volume") => emit("dock:media-volume", &sanitize_volume(&msg["volume"], truthy(&msg["external"]))),
            Some("audio-device") => emit("dock:audio-device", &sanitize_device(&msg["device"])),
            Some("privacy") => {
                st.privacy = sanitize_privacy(msg);
                emit("dock:privacy", &st.privacy);
            }
            Some("stats") => emit("dock:stats", &sanitize_stats(msg)),
            Some("sessions") => {
                st.sessions = sanitize_sessions(&msg["sessions"]);
                emit("dock:audio-sessions", &sessions_json(&st));
                self.fetch_icons(&mut st);
            }
            Some("status") if msg["status"] == "ready" => {
                // Helper (re)iniciado: el monitor sigue midiendo
                if let Some(command) = &st.stats_command {
                    self.helper.send("media", command);
                }
            }
            _ => {}
        }
    }

    /// Una orden del dock (o del Stream Deck)
    pub fn send(&self, command: &str) {
        self.send_from(DOCK, command);
    }

    /// Una orden de la ventana `label`. El monitor del sistema es uno para todas: "stats N" dice
    /// cada cuánto lo quiere esa ventana (0 = ya no) y al helper se le pide el más corto
    pub fn send_from(&self, label: &str, command: &str) {
        if !is_allowed(command) {
            return;
        }
        let Some(interval) = stats_interval(command) else {
            self.helper.send("media", command);
            return;
        };
        let mut st = self.state.lock().unwrap();
        if interval == 0 {
            st.stats_wanted.remove(label);
        } else {
            st.stats_wanted.insert(label.to_owned(), interval);
        }
        self.apply_stats(&mut st);
    }

    /// Una ventana que se cierra deja de pedir el monitor del sistema
    pub fn forget(&self, label: &str) {
        let mut st = self.state.lock().unwrap();
        if st.stats_wanted.remove(label).is_some() {
            self.apply_stats(&mut st);
        }
    }

    fn apply_stats(&self, st: &mut State) {
        let command = stats_command(&st.stats_wanted);
        if st.stats_command.as_deref().unwrap_or("stats 0") == command {
            return;
        }
        st.stats_command = (command != "stats 0").then(|| command.clone());
        self.helper.send("media", &command);
    }

    /// Pide al helper el icono de los ejecutables nuevos del mezclador; al llegar se vuelve a
    /// mandar la lista con ellos
    fn fetch_icons(self: &Arc<Self>, st: &mut State) {
        let missing: Vec<String> = st.sessions.iter().filter_map(|s| s.exe.clone()).filter(|exe| !st.icons.contains_key(exe)).collect();
        for exe in missing {
            st.icons.insert(exe.clone(), None); // pendiente: no se pide dos veces
            let media = Arc::clone(self);
            tauri::async_runtime::spawn(async move {
                let icon = media.apps.file_icon(&exe).await.as_str().map(String::from);
                let mut st = media.state.lock().unwrap();
                st.icons.insert(exe, icon);
                emit_views(&media.app, "dock:audio-sessions", &sessions_json(&st));
            });
        }
    }

    pub fn last(&self) -> Value {
        self.state.lock().unwrap().last.clone()
    }

    pub fn timeline(&self) -> Value {
        self.state.lock().unwrap().timeline.clone()
    }

    pub fn privacy(&self) -> Value {
        self.state.lock().unwrap().privacy.clone()
    }
}

fn is_allowed(command: &str) -> bool {
    COMMANDS.contains(&command) || SEEK.is_match(command) || VOLUME.is_match(command) || STATS.is_match(command) || SESSIONS.is_match(command)
}

/// Al dock, a la barra superior (si está abierta) y al salvapantallas (lo que suena, si se ve)
fn emit_views(app: &AppHandle, event: &str, payload: &Value) {
    let _ = app.emit_filter(event, payload, |target| match target {
        EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => {
            label == DOCK || label == DESK || crate::screensaver::is_saver(label)
        }
        _ => false,
    });
}

/// El intervalo de "stats N" (ms; 0 = parar)
fn stats_interval(command: &str) -> Option<u32> {
    STATS.is_match(command).then(|| command["stats ".len()..].parse().ok()).flatten()
}

/// La orden para el helper: el intervalo más corto de los que se piden, o parar si nadie lo quiere
fn stats_command(wanted: &HashMap<String, u32>) -> String {
    wanted.values().min().map_or_else(|| "stats 0".to_owned(), |ms| format!("stats {ms}"))
}

/// Apps del mezclador: [{ id, name, level, muted, active, system }] (y el ejecutable aparte)
fn sanitize_sessions(sessions: &Value) -> Vec<AudioSession> {
    let Some(list) = sessions.as_array() else { return Vec::new() };
    list.iter()
        .take(MAX_SESSIONS)
        .filter_map(|s| {
            let id = s["id"].as_str().filter(|id| SESSION_ID.is_match(id))?;
            let name = text(&s["name"], 120).trim().to_owned();
            let level = num(&s["level"], 0.0, 100.0)?;
            if name.is_empty() {
                return None;
            }
            let exe = s["exe"].as_str().filter(|e| !e.is_empty() && e.len() <= 1024 && !e.contains(['\r', '\n'])).map(String::from);
            Some(AudioSession {
                value: json!({
                    "id": id,
                    "name": name,
                    "level": level.round() as i64,
                    "muted": truthy(&s["muted"]),
                    "active": truthy(&s["active"]),
                    "system": truthy(&s["system"]),
                }),
                exe,
            })
        })
        .collect()
}

/// La lista para la UI, con el icono de cada app si ya está
fn sessions_json(st: &State) -> Value {
    Value::Array(
        st.sessions
            .iter()
            .map(|s| {
                let mut value = s.value.clone();
                value["iconUrl"] = s.exe.as_ref().and_then(|exe| st.icons.get(exe).cloned().flatten()).map_or(Value::Null, Value::String);
                value
            })
            .collect(),
    )
}

// --- Validación ----------------------------------------------------------------------------------

/// Como `Boolean(x)` en JavaScript
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn text(v: &Value, max: usize) -> String {
    v.as_str().map(|s| s.chars().take(max).collect()).unwrap_or_default()
}

fn num(v: &Value, min: f64, max: f64) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite() && *n >= min && *n <= max)
}

fn sanitize(state: &Value) -> Value {
    if !state.is_object() {
        return Value::Null;
    }
    let status = match state["status"].as_str() {
        Some(s @ ("playing" | "paused" | "stopped")) => s,
        _ => "stopped",
    };
    let mut out = json!({
        "title": text(&state["title"], 200),
        "artist": text(&state["artist"], 200),
        "album": text(&state["album"], 200),
        "app": text(&state["app"], 60),
        "status": status,
        "canPrevious": truthy(&state["canPrevious"]),
        "canNext": truthy(&state["canNext"]),
    });
    if let Some(thumb) = state["thumbnail"].as_str() {
        if thumb.starts_with("data:image/") && thumb.len() < 900_000 {
            out["thumbnail"] = Value::String(thumb.to_owned());
        }
    }
    out
}

/// Posición de la pista en el instante `updatedAt` (la UI la extrapola)
fn sanitize_timeline(timeline: &Value) -> Value {
    if !timeline.is_object() {
        return Value::Null;
    }
    let (Some(duration), Some(updated_at)) = (
        num(&timeline["durationMs"], 1000.0, 7.0 * 24.0 * 3600.0 * 1000.0),
        num(&timeline["updatedAt"], 0.0, MAX_SAFE_INTEGER),
    ) else {
        return Value::Null;
    };
    json!({
        "positionMs": num(&timeline["positionMs"], 0.0, MAX_SAFE_INTEGER).unwrap_or(0.0).min(duration),
        "durationMs": duration,
        "updatedAt": updated_at,
        "rate": num(&timeline["rate"], 0.01, 16.0).unwrap_or(1.0),
        "canSeek": truthy(&timeline["canSeek"]),
    })
}

/// Volumen general: { level: 0-100, muted, external } (external: cambiado fuera del dock)
fn sanitize_volume(volume: &Value, external: bool) -> Value {
    if !volume.is_object() {
        return Value::Null;
    }
    match num(&volume["level"], 0.0, 100.0) {
        Some(level) => json!({ "level": level.round() as i64, "muted": truthy(&volume["muted"]), "external": external }),
        None => Value::Null,
    }
}

/// cpu/gpu en %, ram en bytes, red en bytes/s
fn sanitize_stats(msg: &Value) -> Value {
    let pct = |v: &Value| num(v, 0.0, 100.0);
    let bytes = |v: &Value| num(v, 0.0, MAX_SAFE_INTEGER).unwrap_or(0.0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    json!({
        "cpu": pct(&msg["cpu"]),
        "gpu": pct(&msg["gpu"]),
        "ram": { "used": bytes(&msg["ram"]["used"]), "total": bytes(&msg["ram"]["total"]) },
        "net": { "down": bytes(&msg["net"]["down"]), "up": bytes(&msg["net"]["up"]) },
        "at": now,
    })
}

/// Apps usando el micrófono o la cámara: { microphone: [{ id, name }], camera: [...] }
fn sanitize_privacy(msg: &Value) -> Value {
    let list = |apps: &Value| -> Value {
        apps.as_array()
            .map(|apps| {
                apps.iter()
                    .take(20)
                    .filter_map(|a| {
                        let id = text(&a["id"], 300);
                        let name = text(&a["name"], 120).trim().to_owned();
                        (!id.is_empty() && !name.is_empty()).then(|| json!({ "id": id, "name": name }))
                    })
                    .collect()
            })
            // Value::default() sería null; la UI espera una lista
            .unwrap_or_else(|| Value::Array(Vec::new()))
    };
    let mut out = Map::new();
    out.insert("microphone".into(), list(&msg["microphone"]));
    out.insert("camera".into(), list(&msg["camera"]));
    Value::Object(out)
}

/// Nueva salida de audio predeterminada: { name }
fn sanitize_device(device: &Value) -> Value {
    let name = text(&device["name"], 120).trim().to_owned();
    if !device.is_object() || name.is_empty() { Value::Null } else { json!({ "name": name }) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitelist() {
        for ok in ["toggle", "mute", "seek 0", "seek 1234567890", "volume +2", "volume -10", "volume-set 100", "stats 0", "stats 100", "stats 99999",
            "sessions-get", "session-volume f6b56ab8 40", "session-mute 491e0a9c"] {
            assert!(is_allowed(ok), "{ok}");
        }
        for bad in ["", "toggle ", "seek", "seek 12345678901", "seek -1", "seek ١٢", "volume 2", "volume +1000", "stats 99", "stats 100000", "stats 0100", "toggle\nnotifications remove 1", "apps list",
            "session-volume F6B56AB8 40", "session-volume f6b56ab 40", "session-volume f6b56ab8 1000", "session-mute f6b56ab8 1", "session-mute ../x"] {
            assert!(!is_allowed(bad), "{bad}");
        }
    }

    #[test]
    fn stats_follow_the_fastest_window() {
        assert_eq!(stats_interval("stats 1500"), Some(1500));
        assert_eq!(stats_interval("stats 0"), Some(0));
        assert_eq!(stats_interval("stats 99"), None);
        assert_eq!(stats_interval("volume +2"), None);

        let mut wanted = HashMap::new();
        assert_eq!(stats_command(&wanted), "stats 0");
        wanted.insert("dock".to_owned(), 1000);
        wanted.insert("desk".to_owned(), 2000);
        assert_eq!(stats_command(&wanted), "stats 1000");
        // El dock deja de mirarlo: la barra superior sigue con el suyo
        wanted.remove("dock");
        assert_eq!(stats_command(&wanted), "stats 2000");
    }

    #[test]
    fn sessions() {
        let list = sanitize_sessions(&json!([
            { "id": "f6b56ab8", "name": " Steam ", "exe": r"C:\Steam\steam.exe", "level": 99.6, "muted": false, "active": true, "system": false },
            { "id": "491e0a9c", "name": "Sonidos del sistema", "exe": null, "level": 0, "muted": true, "active": false, "system": true },
            { "id": "nope", "name": "x", "level": 1 },
            { "id": "00000000", "name": "  ", "level": 1 },
            { "id": "00000001", "name": "Sin nivel" },
        ]));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].value, json!({ "id": "f6b56ab8", "name": "Steam", "level": 100, "muted": false, "active": true, "system": false }));
        assert_eq!(list[0].exe.as_deref(), Some(r"C:\Steam\steam.exe"));
        assert_eq!(list[1].exe, None);

        let mut st = State { sessions: list, ..State::default() };
        st.icons.insert(r"C:\Steam\steam.exe".into(), Some("data:image/png;base64,AA".into()));
        let ui = sessions_json(&st);
        assert_eq!(ui[0]["iconUrl"], "data:image/png;base64,AA");
        assert!(ui[1]["iconUrl"].is_null());
        assert!(ui[0].get("exe").is_none(), "la ruta no llega a la UI");
    }

    #[test]
    fn media_state() {
        assert!(sanitize(&json!(null)).is_null());
        let s = sanitize(&json!({
            "title": "a".repeat(300), "status": "raro", "canNext": 1, "canPrevious": "",
            "thumbnail": "https://example.com/x.png", "extra": true
        }));
        assert_eq!(s["title"].as_str().unwrap().len(), 200);
        assert_eq!(s["status"], "stopped");
        assert_eq!(s["canNext"], true);
        assert_eq!(s["canPrevious"], false);
        assert_eq!(s["artist"], "");
        assert!(s.get("thumbnail").is_none() && s.get("extra").is_none());

        let s = sanitize(&json!({ "status": "playing", "thumbnail": "data:image/png;base64,AAAA" }));
        assert_eq!(s["status"], "playing");
        assert_eq!(s["thumbnail"], "data:image/png;base64,AAAA");
    }

    #[test]
    fn timeline() {
        assert!(sanitize_timeline(&json!({ "durationMs": 500, "updatedAt": 1 })).is_null());
        assert!(sanitize_timeline(&json!({ "durationMs": 5000 })).is_null());
        let t = sanitize_timeline(&json!({ "durationMs": 5000, "updatedAt": 10, "positionMs": 9000, "rate": 0 }));
        assert_eq!(t["positionMs"], 5000.0);
        assert_eq!(t["rate"], 1.0);
        assert_eq!(t["canSeek"], false);
    }

    #[test]
    fn volume_device_privacy_stats() {
        assert_eq!(sanitize_volume(&json!({ "level": 42.6, "muted": true }), false), json!({ "level": 43, "muted": true, "external": false }));
        assert!(sanitize_volume(&json!({ "level": 101 }), true).is_null());

        assert_eq!(sanitize_device(&json!({ "name": "  Auriculares " })), json!({ "name": "Auriculares" }));
        assert!(sanitize_device(&json!({ "name": "   " })).is_null());
        assert!(sanitize_device(&json!("Auriculares")).is_null());

        let p = sanitize_privacy(&json!({ "microphone": [{ "id": "a", "name": " Discord " }, { "id": "", "name": "x" }], "camera": "no" }));
        assert_eq!(p, json!({ "microphone": [{ "id": "a", "name": "Discord" }], "camera": [] }));

        let s = sanitize_stats(&json!({ "cpu": 12.5, "gpu": 150, "ram": { "used": 10 } }));
        assert_eq!(s["cpu"], 12.5);
        assert!(s["gpu"].is_null());
        assert_eq!(s["ram"], json!({ "used": 10.0, "total": 0.0 }));
        assert!(s["at"].as_u64().unwrap() > 0);
    }
}
