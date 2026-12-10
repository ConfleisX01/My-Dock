//! Icono en la bandeja del sistema: el dock no tiene botón en la barra de tareas, así que es la
//! forma de ocultarlo, abrir su configuración, reiniciarlo o cerrarlo.
//!
//! Clic izquierdo: mostrar u ocultar el dock. Clic derecho: el menú.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Wry};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    ToggleDock,
    Settings,
    Restart,
    Quit,
}

const TOGGLE: &str = "toggle";
const SETTINGS: &str = "settings";
const RESTART: &str = "restart";
const QUIT: &str = "quit";

fn action(id: &str) -> Option<Action> {
    match id {
        TOGGLE => Some(Action::ToggleDock),
        SETTINGS => Some(Action::Settings),
        RESTART => Some(Action::Restart),
        QUIT => Some(Action::Quit),
        _ => None,
    }
}

/// Texto de la opción de mostrar u ocultar. Refleja lo que eligió el usuario (no si el monitor
/// del dock está conectado)
fn toggle_text(hidden: bool) -> &'static str {
    if hidden { "Mostrar el dock" } else { "Ocultar el dock" }
}

pub struct Tray {
    toggle: MenuItem<Wry>,
}

impl Tray {
    pub fn set_hidden(&self, hidden: bool) {
        let _ = self.toggle.set_text(toggle_text(hidden));
    }
}

/// Crea el icono. `on_action` corre en el hilo principal
pub fn create(app: &AppHandle, on_action: impl Fn(&AppHandle, Action) + Send + Sync + Clone + 'static) -> tauri::Result<Tray> {
    let toggle = MenuItem::with_id(app, TOGGLE, toggle_text(false), true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &toggle,
            &MenuItem::with_id(app, SETTINGS, "Configuración…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            // En desarrollo no se puede relanzar fuera de `tauri dev` (cerraría Vite): recarga la UI
            &MenuItem::with_id(app, RESTART, if tauri::is_dev() { "Recargar la interfaz" } else { "Reiniciar" }, true, None::<&str>)?,
            &MenuItem::with_id(app, QUIT, "Salir", true, None::<&str>)?,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("dock")
        .tooltip("My Dock")
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let on_menu = on_action.clone();
    builder
        .on_menu_event(move |app, event| {
            if let Some(action) = action(event.id().as_ref()) {
                on_menu(app, action);
            }
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                on_action(tray.app_handle(), Action::ToggleDock);
            }
        })
        .build(app)?;

    Ok(Tray { toggle })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        for (id, expected) in [(TOGGLE, Action::ToggleDock), (SETTINGS, Action::Settings), (RESTART, Action::Restart), (QUIT, Action::Quit)] {
            assert_eq!(action(id), Some(expected));
        }
        assert_eq!(action("otro"), None);
    }
}
