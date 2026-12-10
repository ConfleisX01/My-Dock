//! Color de acento de Windows, como `systemPreferences.getAccentColor()` y el evento
//! "accent-color-changed" de main.cjs: "#rrggbb", o null si no se puede leer.
//!
//! Cambia en Configuración de Windows › Personalización › Colores (o solo, según el fondo).

use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use windows::Foundation::TypedEventHandler;
use windows::UI::ViewManagement::{UIColorType, UISettings};
use windows::core::{IInspectable, Ref};

const DOCK: &str = "dock";

fn read(settings: &UISettings) -> Option<String> {
    let c = settings.GetColorValue(UIColorType::Accent).ok()?;
    Some(format!("#{:02x}{:02x}{:02x}", c.R, c.G, c.B))
}

fn to_value(color: Option<String>) -> Value {
    color.map_or(Value::Null, Value::String)
}

pub struct Accent {
    /// Hay que mantenerlo vivo: si se libera, Windows deja de avisar de los cambios
    settings: Option<UISettings>,
}

impl Accent {
    pub fn get(&self) -> Value {
        to_value(self.settings.as_ref().and_then(read))
    }
}

/// Lee el acento y avisa a la UI ("dock:accent") cuando cambia
pub fn start(app: AppHandle) -> Arc<Accent> {
    let settings = UISettings::new().ok();

    if let Some(s) = &settings {
        let last = Mutex::new(read(s));
        // ColorValuesChanged salta también con el tema claro/oscuro: solo se avisa si cambió el acento
        let handler = TypedEventHandler::<UISettings, IInspectable>::new(move |sender: Ref<UISettings>, _| {
            let color = sender.ok().ok().and_then(read);
            let mut last = last.lock().unwrap();
            if *last != color {
                last.clone_from(&color);
                let _ = app.emit_to(DOCK, "dock:accent", to_value(color));
            }
            Ok(())
        });
        if let Err(err) = s.ColorValuesChanged(&handler) {
            eprintln!("[dock] no se pueden seguir los cambios del color de acento: {err}");
        }
    }

    Arc::new(Accent { settings })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lee el acento real:  cargo test --lib accent -- --ignored --nocapture
    #[test]
    #[ignore = "lee la configuración de Windows"]
    fn read_system_accent() {
        let color = read(&UISettings::new().unwrap()).unwrap();
        assert!(color.len() == 7 && color.starts_with('#'));
        println!("acento: {color}");
    }
}
