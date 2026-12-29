//! Widgets del escritorio: tus paquetes y tus finanzas en una esquina del monitor principal.
//!
//! - La ventana ("widgets") es transparente, sin marco, no se activa al hacerle clic y deja pasar
//!   el ratón fuera de los cuadros (click_through.rs). Va sobre el fondo de pantalla, debajo de
//!   todas las ventanas (window_layer.rs, `Mode::Desktop`): se ve donde se ve el escritorio, y
//!   con "Mostrar escritorio" sube encima de él.
//! - Arriba, en la esquina elegida (derecha o izquierda) del área de trabajo del monitor
//!   principal. Si cambian las pantallas (resolución, escala, la barra de tareas), se recoloca.
//! - Qué se ve lo decide la UI (src/desktop/DesktopWidgets.tsx) con los datos del dock: aquí solo
//!   está la ventana. La crea, la mueve o la cierra el dock con `widgets_set`, al arrancar y
//!   cuando cambian sus ajustes.
//!
//! Hilos: crear la ventana espera al hilo principal, así que `set` nunca se llama desde él
//! (widgets_set es asíncrono), y el hilo principal nunca espera a los candados de aquí.

use crate::click_through::HitRegions;
use crate::display::{self, Monitor, Rect};
use crate::helper::Helper;
use crate::window_layer::{self, WindowLayer};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "widgets";

/// Ancho en píxeles CSS: dos cuadros de 168 con 16 entre ellos (352) y 24 de margen a cada lado
const WIDTH_CSS: f64 = 400.0;
/// Alto máximo: los cuadros y el detalle más largo (el de finanzas, con tres cobros, tres
/// presupuestos y tres movimientos), con su margen. Lo que no tiene nada deja pasar el ratón
const HEIGHT_CSS: f64 = 1080.0;
/// Cada cuánto se mira si cambiaron las pantallas
const POLL: Duration = Duration::from_secs(2);
/// Tras colocarla, otra vez: si Windows la reescala al pasar a un monitor con otra escala, vuelve a
/// su sitio y su tamaño
const REAPPLY: Duration = Duration::from_millis(300);
/// Una ventana que se está cerrando no se reutiliza (desaparecería): se espera a que se vaya
const CLOSING_WAIT: Duration = Duration::from_millis(2000);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Corner {
    Right,
    Left,
}

impl Corner {
    /// "left" o, cualquier otra cosa, "right" (la de la maqueta)
    pub fn parse(value: &str) -> Corner {
        if value == "left" { Corner::Left } else { Corner::Right }
    }
}

/// Dónde va: arriba, en la esquina elegida del área de trabajo del monitor principal (en píxeles
/// físicos, con su escala)
fn area(monitors: &[Monitor], corner: Corner) -> Option<Rect> {
    let monitor = monitors.iter().find(|m| m.primary).or_else(|| monitors.first())?;
    let work = monitor.work_area;
    let width = ((WIDTH_CSS * monitor.scale).round() as i32).min(work.width).max(1);
    let height = ((HEIGHT_CSS * monitor.scale).round() as i32).min(work.height).max(1);
    let x = match corner {
        Corner::Right => work.x + work.width - width,
        Corner::Left => work.x,
    };
    Some(Rect { x, y: work.y, width, height })
}

pub struct DesktopWidgets {
    app: AppHandle,
    layer: Arc<WindowLayer>,
    /// None: apagados
    corner: Mutex<Option<Corner>>,
    /// Dónde se colocó la ventana por última vez
    placed: Mutex<Option<Rect>>,
    /// Un cambio (crear, colocar o cerrar) a la vez
    changing: Mutex<()>,
    /// Se pidió cerrarla y aún no llegó su Destroyed
    closing: AtomicBool,
}

/// Hay que llamarlo antes de `helper.start()` (la capa se suscribe a la ventana activa)
pub fn start(app: AppHandle, helper: &Arc<Helper>) -> Arc<DesktopWidgets> {
    let widgets = Arc::new(DesktopWidgets {
        app,
        layer: window_layer::start(helper, window_layer::Mode::Desktop),
        corner: Mutex::new(None),
        placed: Mutex::new(None),
        changing: Mutex::new(()),
        closing: AtomicBool::new(false),
    });
    let watcher = Arc::clone(&widgets);
    thread::spawn(move || {
        loop {
            thread::sleep(POLL);
            watcher.follow_screens();
        }
    });
    widgets
}

impl DesktopWidgets {
    /// Encendidos en esta esquina, o apagados (None). Nunca desde el hilo principal
    pub fn set(&self, corner: Option<Corner>) {
        let _one_at_a_time = self.changing.lock().unwrap();
        *self.corner.lock().unwrap() = corner;
        let Some(corner) = corner else {
            self.close();
            return;
        };
        let Some(area) = area(&display::monitors(), corner) else { return };
        if let Some(window) = self.ensure_window(area) {
            if *self.placed.lock().unwrap() != Some(area) {
                self.place(&window, area);
            }
        }
    }

    /// Su ventana se cerró (lib.rs, al llegar Destroyed)
    pub fn closed(&self) {
        self.closing.store(false, Ordering::SeqCst);
    }

    /// Cambió la resolución, la escala o el área de trabajo del monitor principal (o pasó a ser
    /// otro): a su sitio. Si justo se está creando o cerrando, a la siguiente vuelta
    fn follow_screens(&self) {
        let Some(corner) = *self.corner.lock().unwrap() else { return };
        let Some(area) = area(&display::monitors(), corner) else { return };
        if *self.placed.lock().unwrap() == Some(area) {
            return;
        }
        let Ok(_one_at_a_time) = self.changing.try_lock() else { return };
        if let Some(window) = self.app.get_webview_window(LABEL) {
            self.place(&window, area);
        }
    }

    /// La ventana, creada si hace falta (con el candado de los cambios cogido)
    fn ensure_window(&self, area: Rect) -> Option<WebviewWindow> {
        if self.closing.load(Ordering::SeqCst) {
            let deadline = Instant::now() + CLOSING_WAIT;
            while self.app.get_webview_window(LABEL).is_some() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            self.closing.store(false, Ordering::SeqCst);
        }
        if let Some(window) = self.app.get_webview_window(LABEL) {
            return Some(window);
        }
        // Como la barra de tareas: nace transparente e ignorando el ratón, así que no se ve nada
        // hasta que carga la UI, ya en su sitio
        let built = WebviewWindowBuilder::new(&self.app, LABEL, WebviewUrl::App("index.html".into()))
            .title("My Dock: widgets del escritorio")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(false)
            .skip_taskbar(true)
            // WS_EX_NOACTIVATE: un clic en un cuadro no le quita el foco a la app activa
            .focusable(false)
            .focused(false)
            .visible(true)
            .build();
        match built {
            Ok(window) => {
                let _ = window.set_ignore_cursor_events(true);
                self.place(&window, area);
                self.layer.attach(window.clone());
                crate::click_through::start(window.clone(), self.app.state::<Arc<HitRegions>>().inner().clone(), false);
                Some(window)
            }
            Err(err) => {
                eprintln!("[widgets] no se pudo crear la ventana: {err}");
                None
            }
        }
    }

    fn place(&self, window: &WebviewWindow, area: Rect) {
        *self.placed.lock().unwrap() = Some(area);
        set_bounds(window, area);
        let w = window.clone();
        thread::spawn(move || {
            thread::sleep(REAPPLY);
            set_bounds(&w, area);
        });
        println!("[widgets] {}x{} en ({}, {})", area.width, area.height, area.x, area.y);
    }

    fn close(&self) {
        *self.placed.lock().unwrap() = None;
        let Some(window) = self.app.get_webview_window(LABEL) else { return };
        self.layer.detach();
        self.closing.store(true, Ordering::SeqCst);
        if let Err(err) = window.destroy() {
            eprintln!("[widgets] no se pudo cerrar la ventana: {err}");
        }
        println!("[widgets] apagados");
    }
}

/// Encolado en el hilo principal, sin esperarlo
fn set_bounds(window: &WebviewWindow, area: Rect) {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = w.set_position(PhysicalPosition::new(area.x, area.y));
        let _ = w.set_size(PhysicalSize::new(area.width.max(1) as u32, area.height.max(1) as u32));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: u32, x: i32, width: i32, height: i32, primary: bool, scale: f64) -> Monitor {
        let bounds = Rect { x, y: 0, width, height };
        Monitor { id, label: format!("Monitor {id}"), bounds, work_area: Rect { height: height - 48, ..bounds }, scale, primary }
    }

    #[test]
    fn top_corner_of_the_primary_work_area() {
        // El vertical a la izquierda y el principal (2K) a la derecha
        let monitors = [monitor(1, -1080, 1080, 1920, false, 1.0), monitor(2, 0, 2560, 1440, true, 1.0)];
        assert_eq!(area(&monitors, Corner::Right), Some(Rect { x: 2560 - 400, y: 0, width: 400, height: 1080 }));
        assert_eq!(area(&monitors, Corner::Left), Some(Rect { x: 0, y: 0, width: 400, height: 1080 }));
    }

    #[test]
    fn scales_and_fits_the_work_area() {
        // Al 150 %: 600 de ancho; el alto no pasa del área de trabajo (1080 - 48)
        let monitors = [monitor(1, 0, 1920, 1080, true, 1.5)];
        assert_eq!(area(&monitors, Corner::Right), Some(Rect { x: 1920 - 600, y: 0, width: 600, height: 1032 }));
        // La barra de tareas arriba: empieza debajo de ella
        let mut top = monitor(1, 0, 2560, 1440, true, 1.0);
        top.work_area = Rect { x: 0, y: 48, width: 2560, height: 1392 };
        assert_eq!(area(&[top], Corner::Left), Some(Rect { x: 0, y: 48, width: 400, height: 1080 }));
    }

    #[test]
    fn without_a_primary_uses_the_first() {
        let monitors = [monitor(7, 100, 1280, 1024, false, 1.0)];
        assert_eq!(area(&monitors, Corner::Right).map(|r| r.x), Some(100 + 1280 - 400));
        assert_eq!(area(&[], Corner::Right), None);
    }

    #[test]
    fn parses_the_corner() {
        assert_eq!(Corner::parse("left"), Corner::Left);
        assert_eq!(Corner::parse("right"), Corner::Right);
        assert_eq!(Corner::parse("arriba"), Corner::Right);
    }
}
