//! Salvapantallas, como los de Linux: tras un rato sin usar el equipo (2 h por defecto), o al pedirlo
//! (el botón de los ajustes rápidos de la barra superior, o Win+L si se eligió), una ventana en
//! cada monitor con el reloj en grande sobre el fondo de pantalla esmerilado (la UI, src/saver/).
//! Cualquier tecla o movimiento del ratón lo quita y la app de antes vuelve a tener el foco. No
//! bloquea el equipo: lo que dejaste corriendo sigue igual.
//!
//! - El rato sin usar no cuenta con una app o un juego en pantalla completa en algún monitor (un
//!   mando no es «usar» para Windows) ni si algo pide que la pantalla siga encendida (un vídeo, una
//!   presentación), si así se eligió. Tampoco con el equipo bloqueado.
//! - Lo quita el teclado o el ratón (GetLastInputInfo) pasado un momento desde que sale: al pedirlo
//!   con un clic o con Win+L, soltar el botón o las teclas no cuenta. La tecla que lo quita la
//!   recibe su ventana (tiene el foco): no le llega a la app de debajo.
//! - Win+L: Windows bloquea antes de que un gancho de teclado pueda impedirlo, así que mientras el
//!   dock está abierto se pone la directiva que quita el bloqueo (DisableLockWorkstation, en HKCU)
//!   y el gancho (win_keys.rs) abre el salvapantallas. Se deshace al desactivarlo y al cerrar el
//!   dock y, si el dock se cerró de golpe, al volver a abrirlo. Con ella puesta tampoco bloquea
//!   Ctrl+Alt+Supr: «Bloquear» del dock (y el del teléfono) la quita un momento (`lock_workstation`).

use crate::display::{self, Monitor};
use crate::paths;
use crate::taskbar;
use crate::wallpaper::Wallpaper;
use crate::win_keys;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Power::{CallNtPowerInformation, ES_DISPLAY_REQUIRED, SystemExecutionState};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, IsWindow, SetForegroundWindow};
use winreg::RegKey;
use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE};

pub const PREFIX: &str = "saver-";
const FILE: &str = "screensaver.json";
const EVENT: &str = "saver:state";

const POLICY_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Policies\System";
const POLICY_VALUE: &str = "DisableLockWorkstation";

/// Cada cuánto se mira el rato sin usar el equipo
const IDLE_POLL: Duration = Duration::from_secs(5);
/// Con el salvapantallas a la vista, cada cuánto se mira si se tocó el teclado o el ratón
const INPUT_POLL: Duration = Duration::from_millis(120);
/// Lo que no cuenta como «tocar» al salir: soltar el botón con el que se pidió o las teclas de Win+L
const GRACE_ASKED: Duration = Duration::from_millis(1200);
const GRACE_IDLE: Duration = Duration::from_millis(300);
/// Tras quitar la directiva para bloquear, cuándo se vuelve a poner
const RELOCK_AFTER: Duration = Duration::from_secs(3);

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetTickCount() -> u32;
}

pub fn is_saver(label: &str) -> bool {
    label.starts_with(PREFIX)
}

// --- Ajustes -------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    /// Sale solo tras `idle_minutes` sin usar el equipo
    pub enabled: bool,
    pub idle_minutes: u32,
    /// En todos los monitores o solo en el principal
    pub all_monitors: bool,
    /// No salir con una app o un juego en pantalla completa
    pub skip_fullscreen: bool,
    /// No salir si algo pide que la pantalla siga encendida (un vídeo)
    pub skip_busy: bool,
    /// Win+L abre el salvapantallas en vez de bloquear
    pub win_l: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config { enabled: true, idle_minutes: 120, all_monitors: true, skip_fullscreen: true, skip_busy: true, win_l: false }
    }
}

impl Config {
    fn merged(&self, patch: &Value) -> Config {
        let flag = |key: &str, current: bool| patch[key].as_bool().unwrap_or(current);
        Config {
            enabled: flag("enabled", self.enabled),
            idle_minutes: patch["idleMinutes"].as_u64().map_or(self.idle_minutes, |m| m.clamp(1, 24 * 60) as u32),
            all_monitors: match patch["monitors"].as_str() {
                Some("all") => true,
                Some("primary") => false,
                _ => self.all_monitors,
            },
            skip_fullscreen: flag("skipFullscreen", self.skip_fullscreen),
            skip_busy: flag("skipBusy", self.skip_busy),
            win_l: flag("winL", self.win_l),
        }
    }

    fn to_json(&self) -> Value {
        json!({
            "enabled": self.enabled,
            "idleMinutes": self.idle_minutes,
            "monitors": if self.all_monitors { "all" } else { "primary" },
            "skipFullscreen": self.skip_fullscreen,
            "skipBusy": self.skip_busy,
            "winL": self.win_l,
        })
    }
}

/// La directiva que quita el bloqueo: si la puso el dock y qué había antes (para dejarlo igual)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Policy {
    applied: bool,
    previous: Option<u32>,
}

fn load(file: &Path) -> (Config, Policy) {
    let saved = std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
    let config = Config::default().merged(&saved);
    let policy = Policy {
        applied: saved["lockPolicy"]["applied"].as_bool().unwrap_or(false),
        previous: saved["lockPolicy"]["previous"].as_u64().map(|v| v as u32),
    };
    (config, policy)
}

fn save(file: &Path, config: &Config, policy: Policy) {
    let mut value = config.to_json();
    value["lockPolicy"] = json!({ "applied": policy.applied, "previous": policy.previous });
    if let Err(err) = paths::write_atomic(file, &serde_json::to_string_pretty(&value).unwrap()) {
        eprintln!("[salvapantallas] no se pudo guardar: {err}");
    }
}

// --- Windows: el rato sin usar, la pantalla pedida, la directiva ---------------------------------

/// Milisegundos desde la última tecla o movimiento del ratón (y la marca de esa última vez)
fn last_input() -> (u32, u32) {
    let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    let now = unsafe { GetTickCount() };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return (0, now);
    }
    (now.wrapping_sub(info.dwTime), info.dwTime)
}

/// Algo pide que la pantalla siga encendida (un reproductor de vídeo, una presentación)
fn display_required() -> bool {
    let mut state = 0u32;
    let status = unsafe { CallNtPowerInformation(SystemExecutionState, None, 0, Some((&mut state as *mut u32).cast()), size_of::<u32>() as u32) };
    status.is_ok() && state & ES_DISPLAY_REQUIRED.0 != 0
}

fn any_fullscreen(monitors: &[Monitor]) -> bool {
    let own = std::process::id();
    monitors.iter().any(|m| taskbar::fullscreen_on(&m.bounds, own))
}

fn read_policy() -> Option<u32> {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(POLICY_KEY, KEY_QUERY_VALUE).ok()?.get_value::<u32, _>(POLICY_VALUE).ok()
}

/// Pone la directiva a `value` (None: la quita)
fn write_policy(value: Option<u32>) -> std::io::Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_flags(POLICY_KEY, KEY_SET_VALUE | KEY_QUERY_VALUE)?;
    match value {
        Some(v) => key.set_value(POLICY_VALUE, &v),
        None => match key.delete_value(POLICY_VALUE) {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        },
    }
}

// --- El salvapantallas ---------------------------------------------------------------------------

/// Lo que tiene a la vista
struct Showing {
    at: Instant,
    /// La marca de la última entrada al salir: si cambia, alguien tocó algo
    input: u32,
    grace: Duration,
    /// La ventana que tenía el foco, para devolvérselo
    previous: Option<isize>,
    reason: &'static str,
    labels: Vec<String>,
    /// El fondo de pantalla ya lo usaba alguien (si no, se suelta al irse)
    wallpaper_in_use: bool,
}

struct State {
    config: Config,
    policy: Policy,
    showing: Option<Showing>,
    /// El motivo por el que no se pudo activar Win+L (para Configuración)
    win_l_error: Option<String>,
}

pub struct Screensaver {
    app: AppHandle,
    file: PathBuf,
    state: Mutex<State>,
}

pub fn start(app: AppHandle, app_data: &Path) -> Arc<Screensaver> {
    let file = paths::data_file(app_data, FILE);
    let (config, policy) = load(&file);
    let saver = Arc::new(Screensaver { app, file, state: Mutex::new(State { config: config.clone(), policy, showing: None, win_l_error: None }) });
    // La de una vez anterior que no se deshizo (el dock se cerró de golpe) o la que toca ahora
    saver.apply_win_l(config.win_l);
    let watcher = Arc::clone(&saver);
    thread::Builder::new().name("screensaver".into()).spawn(move || watcher.watch()).ok();
    saver
}

impl Screensaver {
    /// Para Configuración: los ajustes, si se ve y el rato sin usar el equipo
    pub fn state(&self) -> Value {
        let state = self.state.lock().unwrap();
        json!({
            "config": state.config.to_json(),
            "showing": state.showing.is_some(),
            "idleSeconds": last_input().0 / 1000,
            "winLActive": state.policy.applied,
            "winLError": state.win_l_error,
        })
    }

    pub fn update(self: &Arc<Self>, patch: &Value) -> Value {
        let (config, changed_win_l) = {
            let mut state = self.state.lock().unwrap();
            let next = state.config.merged(patch);
            let changed = next.win_l != state.config.win_l;
            state.config = next.clone();
            save(&self.file, &state.config, state.policy);
            (next, changed)
        };
        if changed_win_l {
            self.apply_win_l(config.win_l);
        }
        self.state()
    }

    /// Pone o quita Win+L en el salvapantallas: la directiva y el gancho
    fn apply_win_l(self: &Arc<Self>, on: bool) {
        let mut state = self.state.lock().unwrap();
        if on && !state.policy.applied {
            let previous = read_policy();
            match write_policy(Some(1)) {
                Ok(()) => {
                    state.policy = Policy { applied: true, previous };
                    POLICY_HELD.store(true, Ordering::SeqCst);
                    state.win_l_error = None;
                    println!("[salvapantallas] Win+L abre el salvapantallas (el bloqueo de Windows, desactivado mientras el dock está abierto)");
                }
                Err(err) => {
                    eprintln!("[salvapantallas] no se pudo desactivar el bloqueo de Windows: {err}");
                    state.win_l_error = Some("Windows no dejó cambiar Win+L".into());
                }
            }
        } else if !on && state.policy.applied {
            restore_policy(&mut state.policy);
            state.win_l_error = None;
        }
        save(&self.file, &state.config, state.policy);
        let hooked = on && state.policy.applied;
        drop(state);
        let me = Arc::clone(self);
        win_keys::set_lock(hooked.then(|| Arc::new(move || me.show("win-l")) as Arc<dyn Fn() + Send + Sync>));
    }

    /// Al cerrar el dock: Win+L vuelve a bloquear (se vuelve a cambiar al abrirlo)
    pub fn shutdown(&self) {
        let mut state = self.state.lock().unwrap();
        if state.policy.applied {
            restore_policy(&mut state.policy);
            save(&self.file, &state.config, state.policy);
        }
        drop(state);
        self.hide();
    }

    /// Lo saca en los monitores que toca. `reason`: manual | win-l | idle
    pub fn show(&self, reason: &'static str) {
        let monitors = display::monitors();
        let labels: Vec<(String, Monitor, bool)> = {
            let mut state = self.state.lock().unwrap();
            if state.showing.is_some() {
                return;
            }
            let primary = crate::desk::target(&monitors).map(|m| m.id);
            let chosen: Vec<&Monitor> = if state.config.all_monitors { monitors.iter().collect() } else { monitors.iter().filter(|m| Some(m.id) == primary).collect() };
            // El principal primero: es el que lleva el reloj grande y el foco
            let mut chosen: Vec<(Monitor, bool)> = chosen.into_iter().map(|m| (m.clone(), Some(m.id) == primary)).collect();
            chosen.sort_by_key(|(_, p)| !*p);
            let labels: Vec<(String, Monitor, bool)> = chosen.into_iter().enumerate().map(|(i, (m, p))| (format!("{PREFIX}{i}"), m, p)).collect();
            let foreground = unsafe { GetForegroundWindow() };
            let wallpaper_in_use = self.app.try_state::<Arc<Wallpaper>>().is_some_and(|w| w.in_use());
            state.showing = Some(Showing {
                at: Instant::now(),
                input: last_input().1,
                grace: if reason == "idle" { GRACE_IDLE } else { GRACE_ASKED },
                previous: (!foreground.is_invalid()).then_some(foreground.0 as isize),
                reason,
                labels: labels.iter().map(|(l, ..)| l.clone()).collect(),
                wallpaper_in_use,
            });
            labels
        };
        println!("[salvapantallas] a la vista en {} monitores ({reason})", labels.len());
        for (label, monitor, primary) in &labels {
            self.open(label, monitor, *primary);
        }
        self.emit(true);
    }

    fn open(&self, label: &str, monitor: &Monitor, primary: bool) {
        let built = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::App("index.html".into()))
            .title("My Dock: salvapantallas")
            .decorations(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .background_color(Color(0, 0, 0, 255))
            .focused(primary)
            .visible(false)
            .build();
        match built {
            Ok(window) => {
                let b = monitor.bounds;
                let _ = window.set_position(PhysicalPosition::new(b.x, b.y));
                let _ = window.set_size(PhysicalSize::new(b.width.max(1) as u32, b.height.max(1) as u32));
                let _ = window.show();
                if primary {
                    let _ = window.set_focus();
                }
            }
            Err(err) => eprintln!("[salvapantallas] no se pudo abrir la ventana: {err}"),
        }
    }

    /// Lo quita y devuelve el foco a la app de antes
    pub fn hide(&self) {
        let Some(showing) = self.state.lock().unwrap().showing.take() else { return };
        for label in &showing.labels {
            if let Some(window) = self.app.get_webview_window(label) {
                let _ = window.destroy();
            }
        }
        if let Some(previous) = showing.previous {
            let hwnd = HWND(previous as *mut _);
            if unsafe { IsWindow(Some(hwnd)) }.as_bool() {
                let _ = unsafe { SetForegroundWindow(hwnd) };
            }
        }
        if !showing.wallpaper_in_use {
            if let Some(wallpaper) = self.app.try_state::<Arc<Wallpaper>>() {
                wallpaper.release();
            }
        }
        println!("[salvapantallas] quitado tras {} s", showing.at.elapsed().as_secs());
        self.emit(false);
    }

    /// Para la página de cada ventana: si es la del principal y por qué salió
    pub fn info(&self, label: &str) -> Value {
        let state = self.state.lock().unwrap();
        let reason = state.showing.as_ref().map(|s| s.reason);
        json!({ "primary": label == format!("{PREFIX}0"), "reason": reason, "monitors": state.showing.as_ref().map_or(0, |s| s.labels.len()) })
    }

    /// Una de sus ventanas se cerró por fuera (Alt+F4): se quita entero
    pub fn closed(&self, label: &str) {
        let ours = self.state.lock().unwrap().showing.as_ref().is_some_and(|s| s.labels.iter().any(|l| l == label));
        if ours {
            self.hide();
        }
    }

    fn emit(&self, showing: bool) {
        let _ = self.app.emit_filter(EVENT, json!({ "showing": showing }), |target| match target {
            EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => {
                label == "dock" || label == crate::desk::LABEL || label == crate::settings_window::LABEL
            }
            _ => false,
        });
    }

    fn watch(&self) {
        loop {
            let shown = self.state.lock().unwrap().showing.as_ref().map(|s| (s.at, s.input, s.grace));
            if let Some((at, input, grace)) = shown {
                thread::sleep(INPUT_POLL);
                let (_, last) = last_input();
                if last != input && at.elapsed() > grace {
                    self.hide();
                } else if last != input {
                    // Dentro del rato de gracia: lo de ahora es la nueva referencia
                    if let Some(s) = self.state.lock().unwrap().showing.as_mut() {
                        s.input = last;
                    }
                }
                continue;
            }
            thread::sleep(IDLE_POLL);
            let config = self.state.lock().unwrap().config.clone();
            if !config.enabled {
                continue;
            }
            let (idle, _) = last_input();
            if u64::from(idle) < u64::from(config.idle_minutes) * 60_000 {
                continue;
            }
            // Con el equipo bloqueado no hay ventana activa
            if unsafe { GetForegroundWindow() }.is_invalid() {
                continue;
            }
            if config.skip_fullscreen && any_fullscreen(&display::monitors()) {
                continue;
            }
            if config.skip_busy && display_required() {
                continue;
            }
            self.show("idle");
        }
    }
}

/// La directiva está puesta por el dock (para bloquear hay que quitarla un momento)
static POLICY_HELD: AtomicBool = AtomicBool::new(false);

/// Bloquear de verdad (el botón del dock, el del buscador, el del teléfono). Con la directiva puesta
/// Windows no deja: se quita un momento y se vuelve a poner ya bloqueado
pub fn lock_workstation() -> bool {
    let held = POLICY_HELD.load(Ordering::SeqCst);
    if held {
        let _ = write_policy(None);
    }
    let ok = unsafe { windows::Win32::System::Shutdown::LockWorkStation() }.is_ok();
    if held {
        thread::spawn(|| {
            thread::sleep(RELOCK_AFTER);
            if POLICY_HELD.load(Ordering::SeqCst) {
                let _ = write_policy(Some(1));
            }
        });
    }
    ok
}

/// Deja la directiva como estaba antes de que el dock la pusiera
fn restore_policy(policy: &mut Policy) {
    match write_policy(policy.previous) {
        Ok(()) => println!("[salvapantallas] Win+L vuelve a bloquear el equipo"),
        Err(err) => eprintln!("[salvapantallas] no se pudo volver a activar el bloqueo de Windows: {err}"),
    }
    *policy = Policy::default();
    POLICY_HELD.store(false, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_merge_and_clamp() {
        let base = Config::default();
        assert!(base.enabled && base.idle_minutes == 120 && base.all_monitors && !base.win_l);
        let next = base.merged(&json!({ "idleMinutes": 0, "monitors": "primary", "winL": true, "skipBusy": "sí" }));
        assert_eq!(next.idle_minutes, 1);
        assert!(!next.all_monitors && next.win_l && next.skip_busy);
        assert_eq!(base.merged(&json!({ "idleMinutes": 99_999 })).idle_minutes, 24 * 60);
        assert_eq!(base.merged(&json!({ "monitors": "todos" })).all_monitors, base.all_monitors);
        // Ida y vuelta
        assert_eq!(Config::default().merged(&next.to_json()), next);
    }

    /// Solo lee: el rato sin usar y si algo pide la pantalla
    #[test]
    #[ignore]
    fn reads_idle_and_display_state() {
        let (idle, _) = last_input();
        println!("sin usar: {} s; pantalla pedida: {}; directiva: {:?}", idle / 1000, display_required(), read_policy());
    }
}
