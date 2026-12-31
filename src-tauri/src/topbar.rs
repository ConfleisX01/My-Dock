//! Barra superior: una franja de lado a lado arriba del monitor principal, como la de GNOME en
//! Ubuntu: actividades y escritorios a la izquierda, la hora en el centro y el sistema a la
//! derecha. La UI es src/topbar/TopBar.tsx.
//!
//! - No tiene ventana propia: va arriba del todo en la del escritorio (desk.rs), con los widgets y
//!   la barra de tareas principal. Aquí se decide su parte de esa ventana: la barra y, debajo,
//!   sitio para lo que abre (el calendario con los avisos, los ajustes rápidos). Siempre en el
//!   monitor principal, el de esa ventana.
//! - Solo reserva la franja de la barra (appbar con SHAppBarMessage, en una ventana invisible de
//!   desk.rs): las ventanas maximizadas quedan debajo de ella.
//! - Lo que enseña del sistema y no da el helper (el idioma del teclado, los escritorios virtuales
//!   y la red) se mira aquí cada poco y se le manda cuando cambia ("topbar:status"). Lo demás
//!   (radios, audio, modo oscuro) lo pide ella al abrir su menú (quick.rs).
//! - Los ajustes van en <datos>/dock-topbar.json; lo que se ve en la barra lo guarda la UI con los
//!   demás ajustes del dock.
//!
//! Hilos: el hilo principal nunca espera al candado de aquí, y con el candado cogido nunca se
//! espera al principal (la reserva se le encola).

use crate::desk::{self, Desk, Part};
use crate::display::{self, Monitor, Rect};
use crate::paths;
use crate::quick;
use crate::taskbar::{Edge, Reserved};
use serde::Serialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const STATUS_EVENT: &str = "topbar:status";

/// Cada cuánto se revisan las pantallas, el teclado y los escritorios
const POLL: Duration = Duration::from_millis(250);
/// La red, cada tantas vueltas (unos 3 s)
const NETWORK_EVERY: u32 = 12;
/// La lista de idiomas, cada tantas vueltas (y siempre que el actual no esté en ella)
const LAYOUTS_EVERY: u32 = 40;
/// Alto de su parte de la ventana en píxeles CSS: la barra y, debajo, lo que abre (el calendario
/// con los avisos, los ajustes rápidos)
const THICKNESS: f64 = 680.0;
/// Lo más que se deja reservar (píxeles CSS)
const MAX_RESERVE: f64 = 64.0;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    /// Que las ventanas maximizadas no la tapen
    pub reserve: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: true, reserve: true }
    }
}

impl Settings {
    /// Aplica los campos válidos de `patch`; lo demás se ignora
    fn merged(&self, patch: &Value) -> Self {
        let mut next = self.clone();
        if let Some(value) = patch.get("enabled").and_then(Value::as_bool) {
            next.enabled = value;
        }
        if let Some(value) = patch.get("reserve").and_then(Value::as_bool) {
            next.reserve = value;
        }
        next
    }
}

fn load(file: &Path) -> Settings {
    let Ok(text) = std::fs::read_to_string(file) else { return Settings::default() };
    serde_json::from_str::<Value>(&text).map(|saved| Settings::default().merged(&saved)).unwrap_or_default()
}

// --- Geometría (sin efectos: se prueba suelta) ---------------------------------------------------

fn css(value: f64, scale: f64) -> i32 {
    (value * scale).round() as i32
}

/// Su parte de la ventana del escritorio: arriba del todo y de lado a lado del monitor (no del área
/// de trabajo: la franja que reserva es suya)
fn area(monitor: &Monitor) -> Rect {
    let b = monitor.bounds;
    Rect { x: b.x, y: b.y, width: b.width, height: css(THICKNESS, monitor.scale).clamp(1, b.height.max(1)) }
}

fn signature(monitors: &[Monitor]) -> Vec<(u32, Rect, u64, bool)> {
    monitors.iter().map(|m| (m.id, m.bounds, m.scale.to_bits(), m.primary)).collect()
}

// --- Gestor --------------------------------------------------------------------------------------

struct Inner {
    settings: Settings,
    /// Monitor de la barra ahora (None: desactivada)
    current: Option<u32>,
    /// Alto de la barra en píxeles CSS, según la UI (0 = nada que reservar)
    bar_css: f64,
    reserved: Option<Reserved>,
}

/// Lo último que se le mandó a la barra del sistema
#[derive(Default)]
struct Status {
    keyboard: Value,
    desktops: Value,
    network: Value,
    sent: Value,
}

pub struct TopBar {
    app: AppHandle,
    desk: Arc<Desk>,
    file: PathBuf,
    inner: Mutex<Inner>,
    status: Mutex<Status>,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

pub fn start(app: AppHandle, desk: Arc<Desk>, app_data: &Path, on_change: impl Fn(Value) + Send + Sync + 'static) -> Arc<TopBar> {
    let file = paths::data_file(app_data, "dock-topbar.json");
    let settings = load(&file);
    Arc::new(TopBar {
        app,
        desk,
        file,
        inner: Mutex::new(Inner { settings, current: None, bar_css: 0.0, reserved: None }),
        status: Mutex::new(Status::default()),
        on_change: Box::new(on_change),
    })
}

impl TopBar {
    /// Con el resto de la app lista: pone la barra si está activada y empieza a vigilar
    pub fn attach(self: &Arc<Self>) {
        {
            let mut inner = self.inner.lock().unwrap();
            self.sync(&mut inner);
        }
        let topbar = Arc::clone(self);
        thread::spawn(move || {
            let mut last = signature(&display::monitors());
            let mut tick = 0u32;
            loop {
                thread::sleep(POLL);
                tick = tick.wrapping_add(1);
                let now = signature(&display::monitors());
                let enabled = {
                    let mut inner = topbar.inner.lock().unwrap();
                    if now != last {
                        last = now;
                        topbar.sync(&mut inner);
                        (topbar.on_change)(topbar.state_of(&inner));
                    }
                    inner.settings.enabled
                };
                if enabled && topbar.app.get_webview_window(desk::LABEL).is_some() {
                    topbar.poll_status(tick);
                }
            }
        });
    }

    pub fn state(&self) -> Value {
        self.state_of(&self.inner.lock().unwrap())
    }

    fn state_of(&self, inner: &Inner) -> Value {
        json!({ "settings": inner.settings, "currentId": inner.current })
    }

    /// Cambia los ajustes desde la UI, los guarda y pone o quita la barra
    pub fn update(&self, patch: &Value) -> Value {
        let mut inner = self.inner.lock().unwrap();
        inner.settings = inner.settings.merged(patch);
        let text = serde_json::to_string_pretty(&inner.settings).unwrap_or_default();
        if let Err(err) = paths::write_atomic(&self.file, &text) {
            eprintln!("[topbar] no se pudieron guardar los ajustes: {err}");
        }
        self.sync(&mut inner);
        let state = self.state_of(&inner);
        (self.on_change)(state.clone());
        state
    }

    /// Alto de la barra (píxeles CSS): lo que se reserva
    pub fn set_reserve(&self, thickness: f64) {
        let thickness = if thickness.is_finite() { thickness.clamp(0.0, MAX_RESERVE) } else { 0.0 };
        let mut inner = self.inner.lock().unwrap();
        if (inner.bar_css - thickness).abs() < 0.5 {
            return;
        }
        inner.bar_css = thickness;
        self.sync(&mut inner);
    }

    /// Al cerrar el dock: devuelve la franja reservada. Sin esperar al candado (la franja es de
    /// desk.rs)
    pub fn shutdown(&self) {
        if let Ok(mut inner) = self.inner.try_lock() {
            inner.reserved = None;
        }
        desk::unreserve(desk::STRIP_TOPBAR);
    }

    /// Lo que enseña del sistema, ahora (al abrirse la barra; luego llega con "topbar:status")
    pub fn status(&self) -> Value {
        let mut status = self.status.lock().unwrap();
        if status.keyboard.is_null() {
            status.keyboard = quick::keyboard();
        }
        if status.network.is_null() {
            status.network = quick::network();
        }
        status.desktops = quick::desktops();
        status.sent = json!({ "keyboard": status.keyboard, "desktops": status.desktops, "network": status.network });
        status.sent.clone()
    }

    /// Una vuelta: el idioma y los escritorios siempre (es barato), la red y la lista de idiomas de
    /// vez en cuando. Solo se manda si cambió algo
    fn poll_status(&self, tick: u32) {
        let mut status = self.status.lock().unwrap();
        let current = quick::keyboard_current();
        let listed = status.keyboard["layouts"].as_array().is_some_and(|l| l.iter().any(|x| x["id"] == current.as_str()));
        if !listed || tick % LAYOUTS_EVERY == 0 {
            status.keyboard = quick::keyboard();
        } else if status.keyboard["current"] != current.as_str() {
            status.keyboard["current"] = Value::String(current);
        }
        status.desktops = quick::desktops();
        if status.network.is_null() || tick % NETWORK_EVERY == 0 {
            status.network = quick::network();
        }
        let next = json!({ "keyboard": status.keyboard, "desktops": status.desktops, "network": status.network });
        if next != status.sent {
            status.sent = next.clone();
            drop(status);
            let _ = self.app.emit_to(desk::LABEL, STATUS_EVENT, next);
        }
    }

    /// Pone todo como dicen los ajustes: su parte de la ventana del escritorio y la reserva, o nada
    fn sync(&self, inner: &mut Inner) {
        let monitors = display::monitors();
        let Some(monitor) = desk::target(&monitors).filter(|_| inner.settings.enabled).cloned() else {
            inner.current = None;
            self.unreserve(inner);
            self.desk.set(Part::TopBar, None);
            return;
        };
        inner.current = Some(monitor.id);
        self.reserve(inner, &monitor);
        let area = area(&monitor);
        self.desk.set(Part::TopBar, Some(area));
        println!("[topbar] en {}: {}x{} en ({}, {})", monitor.label, area.width, area.height, area.x, area.y);
    }

    fn reserve(&self, inner: &mut Inner, monitor: &Monitor) {
        let thickness = css(inner.bar_css, monitor.scale);
        if !inner.settings.reserve || thickness <= 0 {
            self.unreserve(inner);
            return;
        }
        let wanted = Reserved { monitor: monitor.bounds, edge: Edge::Top, thickness };
        if inner.reserved.as_ref() == Some(&wanted) {
            return;
        }
        inner.reserved = Some(wanted.clone());
        let _ = self.app.run_on_main_thread(move || desk::reserve(desk::STRIP_TOPBAR, &wanted));
    }

    fn unreserve(&self, inner: &mut Inner) {
        if inner.reserved.take().is_some() {
            let _ = self.app.run_on_main_thread(|| desk::unreserve(desk::STRIP_TOPBAR));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: u32, label: &str, x: i32, primary: bool, scale: f64) -> Monitor {
        let bounds = Rect { x, y: 0, width: 2560, height: 1440 };
        Monitor { id, label: label.into(), bounds, work_area: Rect { y: 40, height: 1400, ..bounds }, scale, primary }
    }

    #[test]
    fn merges_only_valid_fields() {
        let base = Settings::default();
        assert!(base.enabled && base.reserve);
        let next = base.merged(&json!({ "enabled": false, "reserve": "no", "displayId": 3 }));
        assert!(!next.enabled);
        assert!(next.reserve); // "no" no es un booleano
        // Lo que guardaban versiones anteriores (el monitor elegido) se olvida al guardar
        assert_eq!(serde_json::to_value(&next).unwrap(), json!({ "enabled": false, "reserve": true }));
    }

    #[test]
    fn fills_the_top_of_the_monitor() {
        // Contra el borde de arriba del monitor (no del área de trabajo) y de lado a lado
        let m = monitor(2, "Principal", 0, true, 1.25);
        assert_eq!(area(&m), Rect { x: 0, y: 0, width: 2560, height: 850 });
        let right = monitor(3, "Derecha", 1080, true, 1.0);
        assert_eq!(area(&right), Rect { x: 1080, y: 0, width: 2560, height: 680 });
        // Nunca más alta que el monitor
        let small = Monitor { bounds: Rect { x: 0, y: 0, width: 800, height: 600 }, ..monitor(4, "Chico", 0, false, 1.0) };
        assert_eq!(area(&small).height, 600);
    }
}
