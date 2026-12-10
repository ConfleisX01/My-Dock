//! Click-through sin `forward: true`.
//!
//! En Electron la ventana ignora el ratón pero sigue recibiendo `mousemove`, y la UI decide con
//! `elementFromPoint` (useClickThrough.ts). Tauri no reenvía nada mientras ignora el ratón, así que
//! aquí manda Rust: la UI informa de los rectángulos interactivos (`set_hit_regions`) y un hilo
//! consulta el cursor ~60 veces por segundo y activa o desactiva el click-through según caiga
//! dentro o fuera de alguno.
//!
//! Todo con Win32 directo (GetCursorPos, ScreenToClient, GetDpiForWindow) para no hacer viajes
//! de ida y vuelta al hilo de la ventana en cada consulta.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Runtime, WebviewWindow};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, IsWindow};

const POLL: Duration = Duration::from_millis(16);

/// Rectángulo en píxeles CSS relativos a la ventana (getBoundingClientRect)
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

/// Zonas interactivas de cada ventana (dock y barra de tareas), por su etiqueta
#[derive(Default)]
pub struct HitRegions(Mutex<HashMap<String, Vec<Rect>>>);

impl HitRegions {
    pub fn set(&self, label: &str, rects: Vec<Rect>) {
        self.0.lock().unwrap().insert(label.to_string(), rects);
    }

    fn hit(&self, label: &str, x: f64, y: f64) -> bool {
        self.0.lock().unwrap().get(label).is_some_and(|rects| rects.iter().any(|r| r.contains(x, y)))
    }
}

fn button_down() -> bool {
    // El bit alto indica que la tecla está pulsada ahora mismo
    unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 || GetAsyncKeyState(VK_RBUTTON.0 as i32) < 0 }
}

/// Posición del cursor en píxeles CSS de la ventana, o None si no se puede leer
fn cursor_in_window(hwnd: HWND) -> Option<(f64, f64)> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).ok()?;
        if !ScreenToClient(hwnd, &mut pt).as_bool() {
            return None;
        }
        let scale = GetDpiForWindow(hwnd) as f64 / 96.0;
        if scale <= 0.0 {
            return None;
        }
        Some((pt.x as f64 / scale, pt.y as f64 / scale))
    }
}

pub fn start<R: Runtime>(window: WebviewWindow<R>, regions: Arc<HitRegions>) {
    let Ok(hwnd) = window.hwnd() else {
        eprintln!("[click-through] sin HWND: el dock no dejará pasar los clics");
        return;
    };
    // HWND no es Send: se pasa como entero al hilo
    let raw = hwnd.0 as isize;
    let label = window.label().to_string();

    std::thread::spawn(move || {
        let hwnd = HWND(raw as *mut _);
        let mut ignoring: Option<bool> = None;

        loop {
            std::thread::sleep(POLL);
            if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
                break;
            }
            // Como useClickThrough: no se cambia de estado a mitad de un arrastre
            if ignoring.is_some() && button_down() {
                continue;
            }
            let Some((x, y)) = cursor_in_window(hwnd) else { continue };

            let inside = regions.hit(&label, x, y);
            let ignore = !inside;
            if ignoring != Some(ignore) {
                if window.set_ignore_cursor_events(ignore).is_ok() {
                    ignoring = Some(ignore);
                }
            }
        }
    });
}
