//! Vistas previas de las ventanas en la barra de tareas propia: miniaturas en vivo de DWM, como
//! las de la barra de Windows.
//!
//! DWM las pinta encima de la ventana de la barra (la "destino"), en el rectángulo que se le
//! diga: la UI dibuja la tarjeta con un hueco y manda dónde está el hueco (píxeles CSS de la
//! ventana); aquí se encaja la miniatura en él sin deformarla. Se pintan por encima de todo el
//! HTML de esa ventana, así que la UI solo las pide con la tarjeta ya quieta.
//!
//! Una ventana minimizada no tiene imagen (DWM da solo su barra de título): esa no se pide y la
//! UI deja el icono de la app.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::WebviewWindow;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION, DWM_TNP_SOURCECLIENTAREAONLY, DWM_TNP_VISIBLE,
    DwmQueryThumbnailSourceSize, DwmRegisterThumbnail, DwmUnregisterThumbnail, DwmUpdateThumbnailProperties,
};
use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsWindow};
use windows::core::BOOL;

/// Lo más que se enseña a la vez
const MAX_THUMBNAILS: usize = 12;
/// Menos que esto (píxeles físicos) no es una imagen de la ventana, solo su barra de título
const MIN_SOURCE: i32 = 60;

/// Hueco de una miniatura: la ventana (hwnd como texto) y dónde va, en píxeles CSS
#[derive(Deserialize, Clone, Debug)]
pub struct Slot {
    hwnd: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Rectángulo del tamaño de `source` (ancho, alto) encajado y centrado en `slot`, sin agrandarlo
fn fit(slot: RECT, source: (i32, i32)) -> RECT {
    let (sw, sh) = (f64::from(source.0.max(1)), f64::from(source.1.max(1)));
    let (bw, bh) = (f64::from(slot.right - slot.left), f64::from(slot.bottom - slot.top));
    let scale = (bw / sw).min(bh / sh).min(1.0);
    let (w, h) = ((sw * scale).round() as i32, (sh * scale).round() as i32);
    let left = slot.left + (slot.right - slot.left - w) / 2;
    let top = slot.top + (slot.bottom - slot.top - h) / 2;
    RECT { left, top, right: left + w, bottom: top + h }
}

/// Miniaturas registradas por ventana destino (su etiqueta): ventana origen -> HTHUMBNAIL
#[derive(Default)]
pub struct Thumbnails(Mutex<HashMap<String, HashMap<isize, isize>>>);

impl Thumbnails {
    /// Deja en `window` justo las miniaturas de `slots` (lista vacía: ninguna). Devuelve las
    /// ventanas que se pintan; las demás (minimizadas, cerradas) se quedan con el icono
    pub fn set(&self, window: &WebviewWindow, slots: &[Slot]) -> Vec<String> {
        let Ok(dest) = window.hwnd() else { return Vec::new() };
        let scale = window.scale_factor().unwrap_or(1.0);
        let mut all = self.0.lock().unwrap();
        let mine = all.entry(window.label().to_string()).or_default();

        let wanted: Vec<(isize, &Slot)> = slots
            .iter()
            .take(MAX_THUMBNAILS)
            .filter_map(|s| s.hwnd.parse::<isize>().ok().filter(|&h| h != 0).map(|h| (h, s)))
            .collect();
        mine.retain(|source, thumb| {
            let keep = wanted.iter().any(|(h, _)| h == source);
            if !keep {
                let _ = unsafe { DwmUnregisterThumbnail(*thumb) };
            }
            keep
        });

        let px = |v: f64| (v * scale).round() as i32;
        let mut shown = Vec::new();
        for (source, slot) in wanted {
            let src = HWND(source as *mut _);
            let usable = unsafe { IsWindow(Some(src)).as_bool() && !IsIconic(src).as_bool() };
            if !usable {
                if let Some(thumb) = mine.remove(&source) {
                    let _ = unsafe { DwmUnregisterThumbnail(thumb) };
                }
                continue;
            }
            let thumb = match mine.get(&source) {
                Some(&thumb) => thumb,
                None => match unsafe { DwmRegisterThumbnail(dest, src) } {
                    Ok(thumb) => {
                        mine.insert(source, thumb);
                        thumb
                    }
                    Err(_) => continue,
                },
            };
            let Ok(size) = (unsafe { DwmQueryThumbnailSourceSize(thumb) }) else { continue };
            if size.cx < MIN_SOURCE || size.cy < MIN_SOURCE {
                mine.remove(&source);
                let _ = unsafe { DwmUnregisterThumbnail(thumb) };
                continue;
            }
            let area = RECT { left: px(slot.x), top: px(slot.y), right: px(slot.x + slot.width), bottom: px(slot.y + slot.height) };
            let props = DWM_THUMBNAIL_PROPERTIES {
                dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_VISIBLE | DWM_TNP_OPACITY | DWM_TNP_SOURCECLIENTAREAONLY,
                rcDestination: fit(area, (size.cx, size.cy)),
                rcSource: RECT::default(),
                opacity: 255,
                fVisible: BOOL(1),
                fSourceClientAreaOnly: BOOL(0),
            };
            if unsafe { DwmUpdateThumbnailProperties(thumb, &props) }.is_ok() {
                shown.push(slot.hwnd.clone());
            }
        }
        shown
    }

    /// La ventana destino se cerró: sus miniaturas ya no sirven
    pub fn forget(&self, label: &str) {
        if let Some(mine) = self.0.lock().unwrap().remove(label) {
            for thumb in mine.into_values() {
                let _ = unsafe { DwmUnregisterThumbnail(thumb) };
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_without_stretching() {
        let slot = RECT { left: 10, top: 20, right: 210, bottom: 140 }; // 200 x 120
        // Más ancha que el hueco: ocupa todo el ancho, centrada en alto
        assert_eq!(fit(slot, (1920, 1080)), RECT { left: 10, top: 23, right: 210, bottom: 136 });
        // Más alta: todo el alto, centrada en ancho
        assert_eq!(fit(slot, (600, 1200)), RECT { left: 80, top: 20, right: 140, bottom: 140 });
        // Más pequeña que el hueco: no se agranda
        assert_eq!(fit(slot, (100, 60)), RECT { left: 60, top: 50, right: 160, bottom: 110 });
    }
}
