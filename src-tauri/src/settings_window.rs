//! La ventana de Configuración: una ventana propia en el monitor principal, que se cambia de tamaño
//! y sale en la barra de tareas. No tiene marco: se mueve desde su cabecera (data-tauri-drag-region)
//! y sus botones de minimizar, maximizar y cerrar son de la página (src/components/ScreenPanel.tsx).
//! Antes era un panel dentro de la ventana del dock, en el monitor vertical, que no se podía mover
//! ni tomaba el foco.
//!
//! Carga la misma página que las demás ventanas; main.tsx monta la configuración al ver su
//! etiqueta. La UI de la página pide al dock lo que solo él sabe o hace (src/lib/settings-link.ts).

use crate::display::{self, Monitor, Rect};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "settings";

/// Tamaño de la ventana en píxeles CSS (el del panel de antes, con algo de aire)
const WIDTH_CSS: f64 = 1040.0;
const HEIGHT_CSS: f64 = 860.0;
const MIN_WIDTH_CSS: f64 = 760.0;
const MIN_HEIGHT_CSS: f64 = 560.0;
/// Si la página no avisa de que ya se pintó (settings_ready), se enseña igual
const SHOW_ANYWAY: Duration = Duration::from_secs(3);

/// La página a la que va al abrirse (la lee la UI al cargar)
#[derive(Default)]
pub struct SettingsWindow {
    pending: Mutex<Option<String>>,
}

/// Solo letras y guiones: el nombre de una página (lo valida también la UI)
fn clean(section: Option<String>) -> Option<String> {
    section.filter(|s| !s.is_empty() && s.len() <= 32 && s.chars().all(|c| c.is_ascii_lowercase() || c == '-'))
}

/// Centrada en el área de trabajo del monitor principal, sin pasarse de ella
fn frame(monitors: &[Monitor]) -> Option<Rect> {
    let monitor = monitors.iter().find(|m| m.primary).or_else(|| monitors.first())?;
    let work = monitor.work_area;
    let width = ((WIDTH_CSS * monitor.scale).round() as i32).min(work.width * 95 / 100).max(1);
    let height = ((HEIGHT_CSS * monitor.scale).round() as i32).min(work.height * 95 / 100).max(1);
    Some(Rect { x: work.x + (work.width - width) / 2, y: work.y + (work.height - height) / 2, width, height })
}

/// Abre la ventana en esa página, o la trae al frente (y cambia de página) si ya está abierta.
/// Nunca desde el hilo principal: crear una ventana ahí se bloquea en Windows
pub fn open(app: &AppHandle, section: Option<String>) {
    let section = clean(section);
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Some(section) = section {
            let _ = window.emit_to(LABEL, "settings:section", section);
        }
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    *app.state::<SettingsWindow>().pending.lock().unwrap() = section;

    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Configuración · My Dock")
        .min_inner_size(MIN_WIDTH_CSS, MIN_HEIGHT_CSS)
        .resizable(true)
        // Sin barra de título ni bordes de Windows; la sombra sí (y con ella se nota dónde termina)
        .decorations(false)
        .shadow(true)
        .skip_taskbar(false)
        .focused(true)
        // Hasta que la UI se pinta (settings_ready): así no se ve un recuadro blanco
        .visible(false)
        .build();
    let window = match built {
        Ok(window) => window,
        Err(err) => {
            eprintln!("[configuración] no se pudo crear la ventana: {err}");
            return;
        }
    };
    if let Some(rect) = frame(&display::monitors()) {
        let _ = window.set_size(PhysicalSize::new(rect.width as u32, rect.height as u32));
        let _ = window.set_position(PhysicalPosition::new(rect.x, rect.y));
    }
    let late = window.clone();
    thread::spawn(move || {
        thread::sleep(SHOW_ANYWAY);
        if !late.is_visible().unwrap_or(true) {
            eprintln!("[configuración] la página no avisó: se enseña igual");
            show(&late, None);
        }
    });
}

fn show(window: &WebviewWindow, dark: Option<bool>) {
    if let Some(dark) = dark {
        // El tema de Windows de la ventana (el de su menú y su sombra), el del dock
        let _ = window.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
    }
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// La página ya se pintó: se enseña y recibe la página a la que iba
pub fn ready(window: &WebviewWindow, dark: bool) -> Option<String> {
    if window.label() != LABEL {
        return None;
    }
    show(window, Some(dark));
    window.app_handle().state::<SettingsWindow>().pending.lock().unwrap().take()
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, width: i32, height: i32, primary: bool, scale: f64) -> Monitor {
        let bounds = Rect { x, y: 0, width, height };
        Monitor { id: 1, label: "Monitor".into(), bounds, work_area: Rect { height: height - 48, ..bounds }, scale, primary }
    }

    #[test]
    fn centered_on_the_primary() {
        // El vertical a la izquierda y el principal (2K) a la derecha: en el principal
        let monitors = [monitor(-1080, 1080, 1920, false, 1.0), monitor(0, 2560, 1440, true, 1.0)];
        assert_eq!(frame(&monitors), Some(Rect { x: (2560 - 1040) / 2, y: (1392 - 860) / 2, width: 1040, height: 860 }));
    }

    #[test]
    fn fits_a_small_or_scaled_screen() {
        // 1366×768 al 125 %: no pasa del 95 % del área de trabajo (720 de alto)
        let r = frame(&[monitor(0, 1366, 768, true, 1.25)]).unwrap();
        assert_eq!((r.width, r.height), (1297, 684));
        assert!(r.x >= 0 && r.y >= 0);
        assert_eq!(frame(&[]), None);
    }

    #[test]
    fn only_page_names() {
        assert_eq!(clean(Some("packages".into())), Some("packages".into()));
        assert_eq!(clean(Some("../x".into())), None);
        assert_eq!(clean(Some(String::new())), None);
        assert_eq!(clean(None), None);
    }
}
