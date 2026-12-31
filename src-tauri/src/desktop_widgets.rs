//! Widgets del escritorio: tus paquetes y tus finanzas en una esquina del monitor principal.
//!
//! - No tienen ventana propia: van en la del escritorio (desk.rs), con la barra superior y la
//!   barra de tareas principal. Esa ventana está siempre encima, así que «Mostrar escritorio»
//!   (Win+D) ya no se los lleva; a cambio, se esconden mientras una ventana los pisa, y así solo se
//!   ven donde se ve el escritorio (lo decide la UI con "desk:windows").
//! - Arriba, en la esquina elegida (derecha o izquierda) del área de trabajo del monitor
//!   principal. Si cambian las pantallas (resolución, escala, lo que reservan las barras), se
//!   recolocan.
//! - Qué se ve lo decide la UI (src/desktop/DesktopWidgets.tsx) con los datos del dock: aquí solo
//!   su sitio. Los enciende, mueve o apaga el dock con `widgets_set`, al arrancar y cuando cambian
//!   sus ajustes.

use crate::desk::{self, Desk, Part};
use crate::display::{self, Monitor, Rect};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Ancho en píxeles CSS: dos cuadros de 168 con 16 entre ellos (352) y 24 de margen a cada lado
const WIDTH_CSS: f64 = 400.0;
/// Alto máximo: los cuadros y el detalle más largo (el de finanzas, con tres cobros, tres
/// presupuestos y tres movimientos), con su margen. Lo que no tiene nada deja pasar el ratón
const HEIGHT_CSS: f64 = 1080.0;
/// Cada cuánto se mira si cambiaron las pantallas o el área de trabajo (al reservar una barra)
const POLL: Duration = Duration::from_millis(500);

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

/// Dónde van: arriba, en la esquina elegida del área de trabajo del monitor de la ventana del
/// escritorio (el principal), en píxeles físicos, con su escala
fn area(monitors: &[Monitor], corner: Corner) -> Option<Rect> {
    let monitor = desk::target(monitors)?;
    let work = monitor.work_area;
    let width = ((WIDTH_CSS * monitor.scale).round() as i32).min(work.width).max(1);
    let height = ((HEIGHT_CSS * monitor.scale).round() as i32).min(work.height).max(1);
    let x = match corner {
        Corner::Right => work.x + work.width - width,
        Corner::Left => work.x,
    };
    Some(Rect { x, y: work.y, width, height })
}

#[derive(Default)]
struct State {
    /// None: apagados
    corner: Option<Corner>,
    /// Lo último que se le dijo a la ventana del escritorio
    area: Option<Rect>,
}

pub struct DesktopWidgets {
    desk: Arc<Desk>,
    state: Mutex<State>,
}

pub fn start(desk: Arc<Desk>) -> Arc<DesktopWidgets> {
    let widgets = Arc::new(DesktopWidgets { desk, state: Mutex::new(State::default()) });
    let watcher = Arc::clone(&widgets);
    thread::spawn(move || {
        loop {
            thread::sleep(POLL);
            let mut state = watcher.state.lock().unwrap();
            watcher.follow(&mut state);
        }
    });
    widgets
}

impl DesktopWidgets {
    /// Encendidos en esta esquina, o apagados (None)
    pub fn set(&self, corner: Option<Corner>) {
        let mut state = self.state.lock().unwrap();
        state.corner = corner;
        self.follow(&mut state);
    }

    /// A su sitio según las pantallas de ahora. Con el candado cogido: así un `set` y la vuelta del
    /// vigilante no se pisan
    fn follow(&self, state: &mut State) {
        let area = state.corner.and_then(|corner| area(&display::monitors(), corner));
        if area == state.area {
            return;
        }
        state.area = area;
        self.desk.set(Part::Widgets, area);
        match area {
            Some(a) => println!("[widgets] {}x{} en ({}, {})", a.width, a.height, a.x, a.y),
            None => println!("[widgets] apagados"),
        }
    }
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
        // La barra superior reservada arriba: empiezan debajo de ella
        let mut top = monitor(1, 0, 2560, 1440, true, 1.0);
        top.work_area = Rect { x: 0, y: 32, width: 2560, height: 1408 };
        assert_eq!(area(&[top], Corner::Left), Some(Rect { x: 0, y: 32, width: 400, height: 1080 }));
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
