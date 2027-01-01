//! Backend de My Dock con Tauri.
//!
//! Las tres piezas más delicadas de la ventana del dock:
//!  1. Click-through sin `forward: true` (ver click_through.rs).
//!  2. Una ventana que no roba el foco pero puede pedirlo para escribir (request_focus).
//!  3. Ventana transparente, sin marco, siempre encima y fuera de la barra de tareas.
//!
//! Además lleva el store de ajustes (store.rs) para que la UI arranque con los ajustes reales y
//! el helper .NET (helper.rs) con los módulos portados: multimedia (media.rs), notificaciones
//! (notifications.rs, más el servidor de la red local en remote.rs, que también comparte imágenes
//! con el teléfono: share.rs), la barra de apps (apps.rs) y
//! el historial del portapapeles (clipboard.rs). También una sola instancia con relevo en
//! desarrollo (single_instance.rs), inicio con Windows, color de acento (accent.rs), calendarios
//! .ics (calendar.rs), la búsqueda web de la paleta, los atajos globales (shortcuts.rs) y el
//! monitor del dock (display.rs), la capa de la ventana (window_layer.rs), el lanzador de juegos
//! (games.rs), la luz Hue (hue.rs), la tarjeta del centro de la pantalla para los movimientos
//! del banco y los cobros de las suscripciones (alert.rs) y la ventana del escritorio (desk.rs),
//! con la barra superior (topbar.rs), los widgets (desktop_widgets.rs) y la barra de tareas
//! principal (taskbar.rs). Toda la API del dock que usa la UI está portada
//! (src/lib/tauri-bridge.ts).

mod accent;
mod alert;
mod apps;
mod calendar;
mod camera;
mod click_through;
mod clipboard;
mod deck;
mod desk;
mod desktop_widgets;
mod display;
mod expenses;
mod game_mode;
mod games;
mod helper;
mod http_shortcuts;
mod hue;
mod keys;
mod media;
mod mercadolibre;
mod multipart;
mod notifications;
mod open_with;
mod paths;
mod priority;
mod processes;
mod quick;
mod remote;
mod search;
mod search_index;
mod search_watch;
mod settings_window;
mod share;
mod share_text;
mod shortcuts;
mod single_instance;
mod store;
mod taskbar;
mod thumbnails;
mod topbar;
mod recycle_bin;
mod ai_api;
mod ai_script;
mod screensaver;
mod tray_icons;
mod tray;
mod updater;
mod wallpaper;
mod win_keys;
mod window_layer;

use accent::Accent;
use apps::Apps;
use click_through::{HitRegions, Rect};
use clipboard::Clipboard;
use deck::Deck;
use desk::Desk;
use desktop_widgets::DesktopWidgets;
use display::Display;
use games::Games;
use helper::Helper;
use hue::Hue;
use remote::Remote;
use search::Search;
use share::{Share, Target};
use media::Media;
use notifications::WindowsNotifications;
use shortcuts::Shortcuts;
use serde_json::{Value, json};
use std::os::windows::process::CommandExt;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use store::Store;
use taskbar::Taskbar;
use topbar::TopBar;
use updater::Updater;
use wallpaper::Wallpaper;
use window_layer::WindowLayer;
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri::http::{Response, header};
use tauri::{AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, SetForegroundWindow};

const DOCK: &str = "dock";

/// Ventana que tenía el foco antes de que el dock lo pidiera, para devolvérselo (como HWND en entero)
#[derive(Default)]
struct PreviousForeground(Mutex<Option<isize>>);

/// Las ventanas con la UI del dock: el dock, la del escritorio (la barra superior, los widgets y
/// la barra de tareas principal), las barras de tareas de los demás monitores, las tarjetas del
/// centro y la Configuración. Las de Mercado Libre (mercadolibre.rs) cargan páginas de fuera y no
/// pueden leer los ajustes, las imágenes compartidas ni las portadas (los protocolos propios se
/// registran para todas las ventanas de la app)
fn own_view(label: &str) -> bool {
    label == DOCK
        || label == desk::LABEL
        || label == settings_window::LABEL
        || screensaver::is_saver(label)
        || taskbar::is_bar(label)
        || alert::is_alert(label)
}

/// A todas las ventanas del dock (no a las de Mercado Libre)
fn emit_own<S: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: S) {
    let _ = app.emit_filter(event, payload, |target| match target {
        EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => own_view(label),
        _ => false,
    });
}

/// Lo que enseña también la ventana de Configuración (los monitores, el teléfono, el buscador):
/// al dock y, si está abierta, a ella
fn emit_views<S: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: S) {
    let _ = app.emit_filter(event, payload, |target| match target {
        EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => {
            label == DOCK || label == settings_window::LABEL
        }
        _ => false,
    });
}

/// El estado del buscador: a las de `emit_views` y a la ventana del escritorio (el buscador sale
/// allí, encima de la barra de tareas)
fn emit_search<S: serde::Serialize + Clone>(app: &AppHandle, payload: S) {
    let _ = app.emit_filter("dock:search", payload, |target| match target {
        EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => {
            label == DOCK || label == settings_window::LABEL || label == desk::LABEL
        }
        _ => false,
    });
}

fn forbidden() -> Response<Vec<u8>> {
    Response::builder().status(403).body(Vec::new()).unwrap()
}

// --- Store -----------------------------------------------------------------------------------

#[tauri::command]
fn store_set(app: AppHandle, window: WebviewWindow, store: State<Arc<Store>>, key: String, value: String) {
    store.set(key.clone(), value.clone());
    store_changed(&app, &window, json!({ "key": key, "value": value }));
}

#[tauri::command]
fn store_remove(app: AppHandle, window: WebviewWindow, store: State<Arc<Store>>, key: String) {
    store.remove(&key);
    store_changed(&app, &window, json!({ "key": key, "value": null }));
}

/// Cada ventana (dock y barra de tareas) tiene sus propios stores: lo que guarda una se avisa a
/// las demás para que lo vuelvan a leer (apps fijadas, aspecto, notificaciones...)
fn store_changed(app: &AppHandle, from: &WebviewWindow, payload: Value) {
    if app.webview_windows().len() < 2 {
        return;
    }
    let from = from.label().to_string();
    let _ = app.emit_filter("store:changed", payload, |target| match target {
        EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => *label != from,
        _ => false,
    });
}

// --- Helper y multimedia -----------------------------------------------------------------------

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Raíz del repo en desarrollo. parent() y no "..": la ruta del helper tiene que coincidir con
/// la registrada para su identidad de paquete
fn repo_root() -> Option<&'static Path> {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent()
}

/// Carpeta del helper. En desarrollo, helper\bin del repo: es la carpeta registrada como
/// identidad de paquete (register-identity.ps1), sin la cual no se pueden leer las notificaciones
fn helper_dir(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        Some(repo_root()?.join("helper").join("bin"))
    } else {
        Some(app.path().resource_dir().ok()?.join("helper"))
    }
}

/// NotificationHelper.exe en la carpeta del helper (helper_dir), si existe
fn helper_path(app: &AppHandle) -> Option<PathBuf> {
    let exe = helper_dir(app)?.join("NotificationHelper.exe");
    if exe.exists() {
        Some(exe)
    } else {
        eprintln!("[helper] no encontrado: {} (¿ejecutaste helper/build.ps1?)", exe.display());
        None
    }
}

/// El monitor del sistema ("stats N") lo piden el dock y la barra superior por separado
#[tauri::command]
fn media_command(window: WebviewWindow, media: State<Arc<Media>>, command: String) {
    media.send_from(window.label(), &command);
}

#[tauri::command]
fn media_get(media: State<Arc<Media>>) -> Value {
    media.last()
}

#[tauri::command]
fn media_timeline_get(media: State<Arc<Media>>) -> Value {
    media.timeline()
}

/// El puente pide la privacidad al suscribirse, para no esperar al primer cambio
#[tauri::command]
fn media_privacy_get(media: State<Arc<Media>>) -> Value {
    media.privacy()
}

// --- Notificaciones ----------------------------------------------------------------------------

#[tauri::command]
fn notifications_info(module: State<Arc<WindowsNotifications>>) -> Value {
    module.info()
}

#[tauri::command]
fn notifications_remove(module: State<Arc<WindowsNotifications>>, ids: Vec<Value>) {
    module.remove(&ids);
}

// --- Actualizaciones (updater.rs) --------------------------------------------------------------

#[tauri::command]
fn updater_get(app: AppHandle, updater: State<Arc<Updater>>) -> Value {
    updater.snapshot(&app)
}

/// Comprueba y, si hay versión nueva, la descarga en segundo plano
#[tauri::command]
async fn updater_check(app: AppHandle) -> Value {
    let updater = Arc::clone(&app.state::<Arc<Updater>>());
    updater.check(&app).await
}

/// Instala la descargada: la app se cierra y el instalador la vuelve a abrir
#[tauri::command]
async fn updater_install(app: AppHandle) -> Value {
    let updater = Arc::clone(&app.state::<Arc<Updater>>());
    updater.install(&app).await
}

/// Lo que hay que hacer antes de que el dock termine: al salir y antes de que el instalador de
/// una actualización lo cierre
fn shutdown_services(app: &AppHandle) {
    // No perder la última escritura pendiente
    if let Some(store) = app.try_state::<Arc<Store>>() {
        store.flush();
    }
    // Antes que el helper: avisa a su guardián de que ya se ha devuelto
    if let Some(taskbar) = app.try_state::<Arc<Taskbar>>() {
        taskbar.shutdown();
    }
    if let Some(topbar) = app.try_state::<Arc<TopBar>>() {
        topbar.shutdown();
    }
    if let Some(search) = app.try_state::<Arc<Search>>() {
        search.shutdown();
    }
    // Win+L vuelve a bloquear el equipo (al abrir el dock se vuelve a cambiar)
    if let Some(saver) = app.try_state::<Arc<screensaver::Screensaver>>() {
        saver.shutdown();
    }
    // El script de la IA, si corría: que no se quede solo
    if let Some(script) = app.try_state::<Arc<ai_script::AiScript>>() {
        script.shutdown();
    }
    if let Some(helper) = app.try_state::<Arc<Helper>>() {
        helper.stop();
    }
    // Cierra su stdin: el servicio se desconecta del foco y termina solo
    if let Some(hue) = app.try_state::<Arc<Hue>>() {
        hue.stop();
    }
}

// --- API para la IA local (ai_api.rs) y los programas que más trabajan (processes.rs) ------------

#[tauri::command]
fn ai_api_info(api: State<Arc<ai_api::AiApi>>) -> Value {
    api.info()
}

/// Encenderla o apagarla (abre o cierra el puerto). El dock y Configuración se enteran con
/// «ai-api:changed» (el dock publica su estado solo con ella encendida)
#[tauri::command]
async fn ai_api_set(app: AppHandle, enabled: bool) -> Value {
    let api = Arc::clone(&app.state::<Arc<ai_api::AiApi>>());
    let info = blocking(move || api.set_enabled(enabled), Value::Null).await;
    emit_views(&app, "ai-api:changed", info.clone());
    info
}

#[tauri::command]
fn ai_api_regenerate(app: AppHandle, api: State<Arc<ai_api::AiApi>>) -> Value {
    let info = api.regenerate_token();
    emit_views(&app, "ai-api:changed", info.clone());
    info
}

/// El estado que arma la UI del dock (solo el dock: es el que tiene los datos)
#[tauri::command]
fn ai_api_publish(window: WebviewWindow, api: State<Arc<ai_api::AiApi>>, snapshot: Value) -> Result<(), String> {
    if window.label() != DOCK {
        return Err("Solo el dock".into());
    }
    if !snapshot.is_object() || snapshot.to_string().len() > ai_api::MAX_SNAPSHOT {
        return Err("Estado no válido".into());
    }
    api.publish(snapshot);
    Ok(())
}

/// Lo que responde /api/state ahora (para verlo en Configuración). Tarda: mira los procesos
#[tauri::command]
async fn ai_api_preview(app: AppHandle) -> Value {
    let api = Arc::clone(&app.state::<Arc<ai_api::AiApi>>());
    blocking(move || api.state(), Value::Null).await
}

/// El dock dice si enseñó un aviso de la IA (la respuesta de POST /api/notify)
#[tauri::command]
fn ai_notify_result(window: WebviewWindow, api: State<Arc<ai_api::AiApi>>, request: u64, result: Value) {
    if window.label() == DOCK {
        api.notify_result(request, result);
    }
}

// El script de la IA local (ai_script.rs): lo ejecuta el botón de la barra superior. Qué script y
// qué Python, solo desde el diálogo de archivos o «Crear el de ejemplo» (nunca una ruta de la UI)

fn ai_script_module(app: &AppHandle) -> Arc<ai_script::AiScript> {
    Arc::clone(&app.state::<Arc<ai_script::AiScript>>())
}

/// { script, python, pythonError, timeoutMinutes, mode, modes, example, run }. La primera vez
/// busca Python (lo ejecuta): en otro hilo
#[tauri::command]
async fn ai_script_get(app: AppHandle) -> Value {
    let script = ai_script_module(&app);
    blocking(move || script.state_detected(), Value::Null).await
}

/// Lo ejecuta con ese modo (el de la barra); si ya corre, nada. Solo las ventanas del dock
#[tauri::command]
async fn ai_script_run(app: AppHandle, window: WebviewWindow, mode: String) -> Value {
    let script = ai_script_module(&app);
    if !own_view(window.label()) {
        return script.state();
    }
    blocking(move || script.run(&mode), Value::Null).await
}

#[tauri::command]
fn ai_script_stop(script: State<Arc<ai_script::AiScript>>) -> Value {
    script.stop()
}

/// { timeoutMinutes?, mode?, python: null (buscarlo solo)?, redetect? }
#[tauri::command]
async fn ai_script_set(app: AppHandle, patch: Value) -> Value {
    let script = ai_script_module(&app);
    blocking(move || script.update(&patch), Value::Null).await
}

/// El diálogo de archivos: `what` "script" (un .py) o "python" (su python.exe)
#[tauri::command]
async fn ai_script_pick(app: AppHandle, window: WebviewWindow, what: String) -> Value {
    let script = ai_script_module(&app);
    let python = what == "python";
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().set_parent(&window);
    let dialog = if python {
        dialog.set_title("El Python que ejecuta tu script").add_filter("Python", &["exe"])
    } else {
        let start = script.script_path().and_then(|p| p.parent().map(Path::to_path_buf));
        let dialog = dialog.set_title("Tu script de la IA local").add_filter("Python", &["py", "pyw"]);
        match start {
            Some(dir) => dialog.set_directory(dir),
            None => dialog,
        }
    };
    dialog.pick_file(move |file| {
        let _ = tx.send(file);
    });
    let Some(Ok(path)) = rx.await.ok().flatten().map(|file| file.into_path()) else { return script.state() };
    blocking(move || if python { script.set_python(Some(path)) } else { script.set_script(path) }, Value::Null).await
}

/// El de ejemplo (con las instrucciones de la IA) en %APPDATA%\My Dock\ia, y lo elige
#[tauri::command]
async fn ai_script_create(app: AppHandle) -> Value {
    let script = ai_script_module(&app);
    blocking(move || script.create_example(), Value::Null).await
}

/// «Mostrar en la carpeta» o «Editar» (en el Bloc de notas: abrir un .py con su programa lo
/// ejecutaría)
#[tauri::command]
fn ai_script_open(script: State<Arc<ai_script::AiScript>>, how: String) -> bool {
    let Some(path) = script.script_path() else { return false };
    match how.as_str() {
        "reveal" => tauri_plugin_opener::reveal_item_in_dir(&path).is_ok(),
        "edit" => {
            let notepad = std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from).join("System32").join("notepad.exe");
            Command::new(notepad).arg(&path).spawn().is_ok()
        }
        _ => false,
    }
}

#[tauri::command]
async fn processes_top(app: AppHandle, limit: Option<usize>, min_cpu: Option<f64>) -> Value {
    let processes = Arc::clone(&app.state::<Arc<processes::Processes>>());
    let limit = limit.unwrap_or(5).min(20);
    let min_cpu = min_cpu.unwrap_or(1.0).clamp(0.0, 100.0);
    blocking(move || Value::Array(processes.top(limit, min_cpu).iter().map(|b| b.to_json()).collect()), json!([])).await
}

// --- Salvapantallas (screensaver.rs) ---------------------------------------------------------------

#[tauri::command]
fn saver_get(saver: State<Arc<screensaver::Screensaver>>) -> Value {
    saver.state()
}

#[tauri::command]
async fn saver_set(app: AppHandle, patch: Value) -> Value {
    let saver = Arc::clone(&app.state::<Arc<screensaver::Screensaver>>());
    blocking(move || saver.update(&patch), Value::Null).await
}

/// Lo saca ahora (el botón de los ajustes rápidos, «Probar» en Configuración). Asíncrono: abre ventanas
#[tauri::command]
async fn saver_show(app: AppHandle) {
    let saver = Arc::clone(&app.state::<Arc<screensaver::Screensaver>>());
    blocking(move || saver.show("manual"), ()).await
}

/// Lo quita (la propia ventana, con la primera tecla o clic, sin esperar a que Rust lo note)
#[tauri::command]
async fn saver_hide(app: AppHandle) {
    let saver = Arc::clone(&app.state::<Arc<screensaver::Screensaver>>());
    blocking(move || saver.hide(), ()).await
}

#[tauri::command]
fn saver_info(window: WebviewWindow, saver: State<Arc<screensaver::Screensaver>>) -> Value {
    saver.info(window.label())
}

// Avisos desde el teléfono (remote.rs): todo lanza netsh, así que va fuera del hilo principal

fn remote_state(app: &AppHandle) -> Arc<Remote> {
    Arc::clone(&app.state::<Arc<Remote>>())
}

/// Dirección, token y estado del servidor y del firewall
#[tauri::command]
async fn remote_info(app: AppHandle) -> Value {
    let remote = remote_state(&app);
    tauri::async_runtime::spawn_blocking(move || remote.info()).await.unwrap_or(Value::Null)
}

#[tauri::command]
async fn remote_regenerate_token(app: AppHandle) -> Value {
    let remote = remote_state(&app);
    tauri::async_runtime::spawn_blocking(move || {
        remote.regenerate_token();
        remote.info()
    })
    .await
    .unwrap_or(Value::Null)
}

/// Crea la regla del firewall (Windows pide permiso de administrador). { ok, error?, info }
#[tauri::command]
async fn remote_allow_firewall(app: AppHandle) -> Value {
    let remote = remote_state(&app);
    tauri::async_runtime::spawn_blocking(move || match remote.allow_firewall() {
        Ok(()) => json!({ "ok": true, "info": remote.info() }),
        Err(error) => json!({ "ok": false, "error": error, "info": remote.info() }),
    })
    .await
    .unwrap_or_else(|_| json!({ "ok": false, "error": "No se pudo crear la regla", "info": null }))
}

// Compartir archivos con el teléfono (share.rs). Los diálogos de Windows esperan a que el usuario
// elija: comandos asíncronos

fn share_module(app: &AppHandle) -> Arc<Share> {
    Arc::clone(&app.state::<Arc<Share>>())
}

/// { settings, folder, defaultFolder, filesFolder, defaultFilesFolder, offered, received }
#[tauri::command]
async fn share_get(app: AppHandle) -> Value {
    share_module(&app).state()
}

#[tauri::command]
async fn share_set(app: AppHandle, patch: Value) -> Value {
    share_module(&app).update(&patch)
}

/// Carpeta donde se guarda lo que llega del teléfono: `target` "images" o "files" (el resto)
#[tauri::command]
async fn share_pick_folder(app: AppHandle, window: WebviewWindow, target: Option<String>) -> Value {
    let share = share_module(&app);
    let target = Target::from_name(target.as_deref());
    let title = match target {
        Target::Images => "Carpeta para las imágenes del teléfono",
        Target::Files => "Carpeta para los archivos del teléfono",
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(title)
        .set_directory(share.folder(target))
        .set_parent(&window)
        .pick_folder(move |folder| {
            let _ = tx.send(folder);
        });
    match rx.await.ok().flatten().map(|folder| folder.into_path()) {
        Some(Ok(folder)) => share.set_folder(target, &folder),
        _ => share.state(),
    }
}

/// Archivos de la PC para el teléfono. { added, skipped, state }
#[tauri::command]
async fn share_add_files(app: AppHandle, window: WebviewWindow) -> Value {
    let share = share_module(&app);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Archivos para el teléfono")
        .set_parent(&window)
        .pick_files(move |files| {
            let _ = tx.send(files);
        });
    let paths: Vec<PathBuf> = rx.await.ok().flatten().unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect();
    let (added, skipped) = tauri::async_runtime::spawn_blocking({
        let share = Arc::clone(&share);
        move || share.offer(&paths)
    })
    .await
    .unwrap_or((0, 0));
    json!({ "ok": true, "added": added, "skipped": skipped, "state": share.state() })
}

/// Lo que haya en el portapapeles (una captura o archivos copiados), para el teléfono.
/// `label`: nombre para una captura. { ok, added, error?, state }
#[tauri::command]
async fn share_add_clipboard(app: AppHandle, label: String) -> Value {
    let share = share_module(&app);
    let result = tauri::async_runtime::spawn_blocking({
        let share = Arc::clone(&share);
        move || share.offer_clipboard(&label)
    })
    .await
    .unwrap_or_else(|_| Err("No se pudo leer el portapapeles".into()));
    match result {
        Ok(added) => json!({ "ok": true, "added": added, "state": share.state() }),
        Err(error) => json!({ "ok": false, "added": 0, "error": error, "state": share.state() }),
    }
}

/// Deja de ofrecer un archivo al teléfono (todos con null)
#[tauri::command]
async fn share_remove(app: AppHandle, id: Option<String>) -> Value {
    share_module(&app).remove(id.as_deref())
}

/// Abre un archivo (o lo muestra en su carpeta con `reveal`); sin id, la carpeta de lo recibido
/// (`target` "images" o "files"). Solo ids que conoce share.rs, nunca una ruta de la UI. Un
/// programa o script nunca se ejecuta desde aquí: se muestra en su carpeta
#[tauri::command]
async fn share_open(app: AppHandle, id: Option<String>, reveal: bool, target: Option<String>) -> bool {
    let share = share_module(&app);
    let result = match id {
        Some(id) => match share.path_of(&id) {
            Some(path) if reveal || share::is_program(&path) => tauri_plugin_opener::reveal_item_in_dir(path),
            Some(path) => tauri_plugin_opener::open_path(path, None::<&str>),
            None => return false,
        },
        None => {
            let folder = share.folder(Target::from_name(target.as_deref()));
            let _ = std::fs::create_dir_all(&folder);
            tauri_plugin_opener::open_path(folder, None::<&str>)
        }
    };
    result.is_ok()
}

// Botones del teléfono (deck.rs): se configuran aquí y se pulsan en la página del teléfono

#[tauri::command]
fn deck_get(deck: State<Arc<Deck>>) -> Value {
    deck.state()
}

/// { enabled?, columns? }
#[tauri::command]
fn deck_set(deck: State<Arc<Deck>>, patch: Value) -> Value {
    deck.update(&patch)
}

/// Crea o cambia un botón. { ok, id?, error?, state }
#[tauri::command]
fn deck_save(deck: State<Arc<Deck>>, button: Value) -> Value {
    match deck.save_button(&button) {
        Ok(id) => json!({ "ok": true, "id": id, "state": deck.state() }),
        Err(error) => json!({ "ok": false, "error": error, "state": deck.state() }),
    }
}

#[tauri::command]
fn deck_remove(deck: State<Arc<Deck>>, id: String) -> Value {
    deck.remove_button(&id)
}

#[tauri::command]
fn deck_move(deck: State<Arc<Deck>>, id: String, index: usize) -> Value {
    deck.move_button(&id, index)
}

/// "Probar": hace lo que diga el botón ya guardado. { ok, error? }. En otro hilo: abrir una app
/// espera al helper
#[tauri::command]
async fn deck_try(app: AppHandle, id: String) -> Value {
    let deck = Arc::clone(&app.state::<Arc<Deck>>());
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        let _ = tx.send(deck.try_button(&id));
    });
    match rx.await {
        Ok(Ok(_)) => json!({ "ok": true }),
        Ok(Err(error)) => json!({ "ok": false, "error": error }),
        Err(_) => json!({ "ok": false, "error": "No se pudo probar" }),
    }
}

/// Archivo o carpeta para un botón "Abrir"; null si se cancela
#[tauri::command]
async fn deck_pick(app: AppHandle, window: WebviewWindow, folder: bool) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().set_parent(&window);
    if folder {
        dialog.set_title("Carpeta que abrirá el botón").pick_folder(move |path| {
            let _ = tx.send(path);
        });
    } else {
        dialog.set_title("Archivo que abrirá el botón").pick_file(move |path| {
            let _ = tx.send(path);
        });
    }
    let path = rx.await.ok().flatten()?.into_path().ok()?;
    Some(path.to_string_lossy().into_owned())
}

/// Funciones del dock para los botones del teléfono. Ninguna le da el foco al dock: pulsar un botón
/// no debe sacarte del juego o de OBS
fn deck_dock(app: &AppHandle, function: deck::DockFunction) -> Result<(), String> {
    use deck::DockFunction;
    match function {
        // Las hace la UI (No molestar y el temporizador viven allí)
        DockFunction::Dnd | DockFunction::Timer => app.emit_to(DOCK, "dock:deck", function).map_err(|err| err.to_string()),
        DockFunction::ToggleDock => {
            let hidden = app.try_state::<Arc<Display>>().is_some_and(|d| d.user_hidden());
            set_dock_hidden(app, !hidden);
            Ok(())
        }
        DockFunction::Light => match app.try_state::<Arc<Hue>>() {
            Some(hue) if hue.command(&json!({ "cmd": "toggle" })) => Ok(()),
            _ => Err("La luz no está conectada: actívala en Configuración › Píldoras".into()),
        },
        DockFunction::Lock => screensaver::lock_workstation().then_some(()).ok_or_else(|| "No se pudo bloquear la PC".to_owned()),
    }
}

/// Miniatura para Configuración: http://dockshare.localhost/<id>
fn share_preview_response(app: &AppHandle, path: &str) -> Response<Vec<u8>> {
    let id = path.trim_start_matches('/');
    match app.try_state::<Arc<Share>>().and_then(|share| share.preview(id)) {
        Some(preview) => Response::builder()
            .header(header::CONTENT_TYPE, preview.1)
            .header(header::CACHE_CONTROL, "max-age=3600")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(preview.0.clone())
            .unwrap(),
        None => Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

/// Solo se abren apps que el propio helper ha reportado (nunca una ruta arbitraria de la UI)
#[tauri::command]
fn open_app(module: State<Arc<WindowsNotifications>>, app_id: String) {
    if notifications::clean_app_id(&json!(app_id)).is_none() || !module.is_known_app(&app_id) {
        return;
    }
    let _ = Command::new("explorer.exe").arg(format!("shell:AppsFolder\\{app_id}")).spawn();
}

/// Páginas de Configuración de Windows que la UI puede abrir (lista cerrada)
#[tauri::command]
fn open_settings(page: String) {
    let uri = match page.as_str() {
        "notifications" => "ms-settings:notifications",
        "privacy" => "ms-settings:privacy-notifications",
        "focus" => "ms-settings:quiethours",
        "microphone" => "ms-settings:privacy-microphone",
        "camera" => "ms-settings:privacy-webcam",
        "battery" => "ms-settings:batterysaver",
        _ => return,
    };
    let _ = Command::new("explorer.exe").arg(uri).spawn();
}

/// Identidad de paquete del helper: Windows solo deja leer las notificaciones a apps con
/// identidad. Se registra un "sparse package" que apunta a la carpeta del helper (requiere el
/// Modo de desarrollador). Asíncrono: PowerShell tarda unos segundos y no debe bloquear la UI.
#[tauri::command]
async fn register_helper_identity(app: AppHandle) -> Value {
    let script = if cfg!(debug_assertions) {
        repo_root().map(|root| root.join("helper").join("register-identity.ps1"))
    } else {
        app.path().resource_dir().ok().map(|dir| dir.join("helper-identity").join("register-identity.ps1"))
    };
    let (Some(script), Some(dir)) = (script, helper_dir(&app)) else {
        return json!({ "ok": false, "message": "No se encontró la carpeta del helper" });
    };

    let output = tauri::async_runtime::spawn_blocking(move || {
        Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(script)
            .arg("-ExternalLocation")
            .arg(dir)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
    })
    .await;

    let output = match output {
        Ok(Ok(output)) => output,
        Ok(Err(err)) => return json!({ "ok": false, "message": err.to_string() }),
        Err(err) => return json!({ "ok": false, "message": err.to_string() }),
    };

    if output.status.success() {
        // El helper necesita arrancar de nuevo para tener la identidad
        app.state::<Arc<Helper>>().restart();
        return json!({ "ok": true, "message": "Identidad registrada" });
    }

    let text = format!("{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let message: String = lines[lines.len().saturating_sub(3)..].join(" ").chars().take(400).collect();
    let code = output.status.code().map_or("?".into(), |c| c.to_string());
    json!({ "ok": false, "message": if message.is_empty() { format!("PowerShell terminó con código {code}") } else { message } })
}

/// Atajo para probar sin escribir curl: Ctrl+Alt+Mayús+N (Ctrl+Alt+N abre las notificaciones)
fn register_test_shortcut(app: &AppHandle) {
    let samples = [
        json!({ "variant": "default", "title": "Nuevo mensaje", "source": "Whatsapp", "message": "Hola, ¿estás disponible para una llamada rápida?" }),
        json!({ "variant": "success", "title": "Build completado", "source": "CI", "message": "La compilación terminó sin errores." }),
        json!({ "variant": "info", "title": "Recordatorio", "source": "Calendario", "message": "Reunión de equipo en 10 minutos." }),
        json!({ "variant": "warning", "title": "Batería baja", "source": "Sistema", "message": "Queda un 15% de batería." }),
        json!({ "variant": "danger", "title": "Falló el despliegue", "source": "CI", "message": "El job 'deploy' terminó con error." }),
    ];
    let next = std::sync::atomic::AtomicUsize::new(0);

    let result = app.global_shortcut().on_shortcut("ctrl+alt+shift+KeyN", move |app, _shortcut, event| {
        if event.state != ShortcutState::Pressed {
            return;
        }
        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if let Some(n) = notifications::normalize(&samples[i % samples.len()], "Sistema", "local") {
            notifications::push(app, &n);
        }
    });
    if let Err(err) = result {
        eprintln!("[notificaciones] no se pudo registrar Ctrl+Alt+Mayús+N (¿está en uso?): {err}");
    }
}

// --- Barra de apps -------------------------------------------------------------------------------
// Asíncronos: esperan respuestas del helper y no deben bloquear la UI. Reciben AppHandle (y no
// State) para poder devolver el valor sin Result.

fn apps_module(app: &AppHandle) -> Arc<Apps> {
    app.state::<Arc<Apps>>().inner().clone()
}

#[tauri::command]
async fn apps_list(app: AppHandle, refresh: bool) -> Value {
    apps_module(&app).list(refresh).await
}

#[tauri::command]
async fn apps_icon(app: AppHandle, id: String) -> Value {
    apps_module(&app).app_icon(&id).await
}

/// Diálogo para elegir un ejecutable o acceso directo; devuelve el elemento listo para fijar
#[tauri::command]
async fn apps_pick_file(app: AppHandle, window: WebviewWindow) -> Value {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Añadir a la barra de apps")
        .add_filter("Aplicaciones y accesos directos", &apps::FILE_EXTENSIONS)
        .set_parent(&window)
        .pick_file(move |file| {
            let _ = tx.send(file);
        });

    let Some(Ok(path)) = rx.await.ok().flatten().map(|file| file.into_path()) else { return Value::Null };
    apps_module(&app).pinned_file(path).await
}

#[tauri::command]
fn apps_launch(item: Value) -> Value {
    apps::launch(&item)
}

#[tauri::command]
fn apps_watch(window: WebviewWindow, apps: State<Arc<Apps>>, targets: Vec<Value>) {
    apps.watch(window.label(), &targets);
}

#[tauri::command]
async fn apps_activate(app: AppHandle, item: Value) -> Value {
    apps_module(&app).activate(&item).await
}

/// Ventanas (barras de tareas) que usan la lista de ventanas abiertas: con varias barras, la que
/// se cierra no se la apaga a las demás
#[derive(Default)]
struct WindowListUsers(Mutex<HashSet<String>>);

fn use_window_list(app: &AppHandle, label: &str, on: bool) {
    let any = {
        let Some(users) = app.try_state::<WindowListUsers>() else { return };
        let mut users = users.0.lock().unwrap();
        if on {
            users.insert(label.to_string());
        } else {
            users.remove(label);
        }
        !users.is_empty()
    };
    if let Some(apps) = app.try_state::<Arc<Apps>>() {
        apps.list_windows(any);
    }
}

/// Vistas previas de las ventanas (miniaturas de DWM) en los huecos que dice la barra. Síncrono:
/// solo toca su propio candado
#[tauri::command]
fn thumbnails_set(window: WebviewWindow, thumbnails: State<thumbnails::Thumbnails>, slots: Vec<thumbnails::Slot>) -> Vec<String> {
    if !taskbar::is_bar(window.label()) && window.label() != desk::LABEL {
        return Vec::new();
    }
    thumbnails.set(&window, &slots)
}

/// Archivos soltados sobre un icono de la barra: se abren con esa app. `target`: `{ group }` o
/// `{ kind, target }`
#[tauri::command]
async fn apps_open_files(app: AppHandle, target: Value, files: Vec<String>) -> bool {
    let files = open_with::usable(&files);
    let Some(opener) = (!files.is_empty()).then(|| apps_module(&app).drop_opener(&target)).flatten() else { return false };
    open_with::open(opener, files)
}

/// Programas o accesos directos soltados en la barra fuera de los iconos: se fijan
#[tauri::command]
async fn apps_pin_files(app: AppHandle, files: Vec<String>) -> usize {
    apps_module(&app).pin_files(&open_with::usable(&files)).await
}

/// Iconos de la bandeja de Windows para la barra de tareas (asíncrono: se le pregunta al Explorador)
#[tauri::command]
async fn tray_icons_list(app: AppHandle) -> Vec<tray_icons::TrayIcon> {
    app.state::<Arc<tray_icons::TrayIcons>>().list()
}

/// Clic en un icono de la bandeja: left | right | double
#[tauri::command]
async fn tray_icons_click(app: AppHandle, key: String, click: String) -> bool {
    app.state::<Arc<tray_icons::TrayIcons>>().click(&key, &click)
}

/// La papelera de la barra de tareas: si tiene algo (asíncrono: lo pregunta al Shell en otro hilo)
#[tauri::command]
async fn recycle_bin_full() -> bool {
    recycle_bin::full()
}

/// Los iconos de Windows de la papelera: { empty, full }
#[tauri::command]
async fn recycle_bin_icons() -> Value {
    recycle_bin::icons()
}

/// Barra de tareas propia: lista de ventanas abiertas ("apps:windows") mientras está activa
#[tauri::command]
fn apps_windows(app: AppHandle, window: WebviewWindow, apps: State<Arc<Apps>>, on: bool) -> Value {
    use_window_list(&app, window.label(), on);
    apps.windows()
}

#[tauri::command]
async fn apps_window(app: AppHandle, action: String, hwnd: String) -> Value {
    apps_module(&app).window_action(&action, &hwnd).await
}

/// Fija la app de una ventana: lo hace el dock, que recibe "dock:pin"
#[tauri::command]
async fn apps_pin_window(app: AppHandle, hwnd: String) -> bool {
    apps_module(&app).pin_window(&hwnd).await
}

// --- Portapapeles --------------------------------------------------------------------------------

fn clipboard_module(app: &AppHandle) -> Arc<Clipboard> {
    app.state::<Arc<Clipboard>>().inner().clone()
}

#[tauri::command]
fn clipboard_list(clipboard: State<Arc<Clipboard>>) -> Value {
    clipboard.list()
}

#[tauri::command]
fn clipboard_enable(clipboard: State<Arc<Clipboard>>, enabled: bool) {
    clipboard.set_enabled(enabled);
}

// copy y paste escriben en el portapapeles (una imagen grande tarda): fuera del hilo principal
#[tauri::command]
async fn clipboard_copy(app: AppHandle, id: String) -> bool {
    let clipboard = clipboard_module(&app);
    tauri::async_runtime::spawn_blocking(move || clipboard.copy(&id)).await.unwrap_or(false)
}

#[tauri::command]
async fn clipboard_paste(app: AppHandle, id: String, delay_ms: Option<f64>) -> bool {
    let clipboard = clipboard_module(&app);
    let delay = delay_ms.filter(|d| d.is_finite()).unwrap_or(0.0);
    tauri::async_runtime::spawn_blocking(move || clipboard.paste(&id, delay)).await.unwrap_or(false)
}

#[tauri::command]
fn clipboard_pin(clipboard: State<Arc<Clipboard>>, id: String, pinned: bool) {
    clipboard.pin(&id, pinned);
}

#[tauri::command]
fn clipboard_remove(clipboard: State<Arc<Clipboard>>, id: String) {
    clipboard.remove(&id);
}

#[tauri::command]
fn clipboard_clear(clipboard: State<Arc<Clipboard>>) {
    clipboard.clear();
}

// --- Sistema: acento, inicio con Windows, calendarios y búsqueda web --------------------------

#[tauri::command]
fn accent_get(accent: State<Arc<Accent>>) -> Value {
    accent.get()
}

/// En desarrollo el ejecutable carga la UI del servidor de Vite: registrarlo para el inicio de
/// sesión abriría un dock vacío, así que solo se permite con la app compilada (instalador)
fn login_state(app: &AppHandle) -> Value {
    if tauri::is_dev() {
        return json!({
            "openAtLogin": false,
            "dev": true,
            "unavailable": "En desarrollo no se registra: instala la versión compilada (npx tauri build)",
        });
    }
    json!({ "openAtLogin": app.autolaunch().is_enabled().unwrap_or(false), "dev": false })
}

#[tauri::command]
fn login_get(app: AppHandle) -> Value {
    login_state(&app)
}

#[tauri::command]
fn login_set(app: AppHandle, open_at_login: bool) -> Value {
    if !tauri::is_dev() {
        let launcher = app.autolaunch();
        let result = if open_at_login { launcher.enable() } else { launcher.disable() };
        if let Err(err) = result {
            eprintln!("[dock] no se pudo cambiar el inicio con Windows: {err}");
        }
    }
    login_state(&app)
}

#[tauri::command]
async fn calendar_fetch(url: String) -> Value {
    calendar::fetch(url).await
}

/// Paleta de comandos: la UI solo manda el texto; la URL se arma aquí (nunca una URL de fuera)
#[tauri::command]
fn web_search(query: String) {
    let query: String = query.trim().chars().take(500).collect();
    if query.is_empty() {
        return;
    }
    if let Ok(url) = reqwest::Url::parse_with_params("https://www.google.com/search", [("q", query.as_str())]) {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    }
}

/// Abrir en el navegador un enlace guardado por el usuario (Apps por probar): solo http(s)
#[tauri::command]
fn open_link(url: String) -> bool {
    match reqwest::Url::parse(url.trim()) {
        Ok(url) if matches!(url.scheme(), "https" | "http") => tauri_plugin_opener::open_url(url.as_str(), None::<&str>).is_ok(),
        _ => false,
    }
}

// --- Click-through ---------------------------------------------------------------------------

#[tauri::command]
fn set_hit_regions(window: WebviewWindow, regions: State<Arc<HitRegions>>, rects: Vec<Rect>) {
    regions.set(window.label(), rects);
}

// --- Foco ------------------------------------------------------------------------------------

/// Pedir o soltar el foco. La ventana es focusable(false) (WS_EX_NOACTIVATE)
/// para no robar el foco; un campo de texto lo pide al activarse y lo devuelve al salir.
#[tauri::command]
fn request_focus(window: WebviewWindow, previous: State<PreviousForeground>, focus: bool) {
    let Ok(hwnd) = window.hwnd() else { return };
    let foreground = unsafe { GetForegroundWindow() };

    if focus {
        take_focus(&window, &previous);
    } else {
        let _ = window.set_focusable(false);
        // Se devuelve el foco a la ventana que lo tenía
        if foreground == hwnd {
            if let Some(prev) = previous.0.lock().unwrap().take() {
                let ok = unsafe { SetForegroundWindow(HWND(prev as *mut _)) }.as_bool();
                println!("[focus] devuelto a {prev:#x} ({})", if ok { "ok" } else { "falló" });
            }
        }
    }
}

/// El dock toma el foco y recuerda quién lo tenía, para devolvérselo con request_focus(false)
fn take_focus(window: &WebviewWindow, previous: &PreviousForeground) {
    let Ok(hwnd) = window.hwnd() else { return };
    let foreground = unsafe { GetForegroundWindow() };
    // El dock y la del escritorio no se activan con los clics: si el foco pasa de una a otra (el
    // buscador de una abre una píldora de la otra), la de antes sigue siendo la app de antes
    let passing = [DOCK, desk::LABEL].iter().any(|label| app_hwnd(window.app_handle(), label) == Some(foreground));
    if foreground != hwnd && !foreground.is_invalid() && !passing {
        *previous.0.lock().unwrap() = Some(foreground.0 as isize);
    }
    let _ = window.set_focusable(true);
    let _ = window.set_focus();
    println!("[focus] pedido (antes tenía el foco {:?})", foreground.0);
}

fn app_hwnd(app: &AppHandle, label: &str) -> Option<HWND> {
    app.get_webview_window(label).and_then(|w| w.hwnd().ok())
}

// --- Monitor del dock ---------------------------------------------------------------------------

#[tauri::command]
fn display_get(display: State<Arc<Display>>) -> Value {
    display.state()
}

#[tauri::command]
fn display_set(display: State<Arc<Display>>, patch: Value) -> Value {
    if !patch.is_object() {
        return display.state();
    }
    display.update(&patch)
}

// --- Lanzador de juegos ------------------------------------------------------------------------

#[tauri::command]
async fn games_list(app: AppHandle) -> Vec<games::Game> {
    app.state::<Arc<Games>>().inner().clone().list().await
}

/// La UI solo manda el id ("steam:730"): se lanza lo que haya en la lista leída aquí
#[tauri::command]
async fn games_launch(app: AppHandle, id: String) -> Result<(), String> {
    app.state::<Arc<Games>>().inner().clone().launch(&id).await
}

#[tauri::command]
fn game_mode_get(mode: State<Arc<game_mode::GameMode>>) -> Value {
    mode.state()
}

/// Ajustes de Configuración › Concentración › Modo juego; devuelve el estado (puede terminar la partida actual)
#[tauri::command]
fn game_mode_set(mode: State<Arc<game_mode::GameMode>>, config: game_mode::Config) -> Value {
    mode.configure(config)
}

/// Portadas de Steam: http://steam-cover.localhost/<appid>
fn cover_response(app: &AppHandle, path: &str) -> Response<Vec<u8>> {
    let appid = path.trim_start_matches('/');
    let file = app.try_state::<Arc<Games>>().and_then(|games| games.cover(appid));
    match file.and_then(|f| std::fs::read(f).ok()) {
        Some(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, "image/jpeg")
            .header(header::CACHE_CONTROL, "max-age=86400")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(bytes)
            .unwrap(),
        None => Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

// --- Luz Hue ------------------------------------------------------------------------------------
// La UI enciende el servicio si la píldora está activada y manda comandos (hue.rs los valida)

/// hue/hue_service.py: en desarrollo, el del repo; compilado, el de los recursos
fn hue_script(app: &AppHandle) -> Option<PathBuf> {
    let dir = if cfg!(debug_assertions) { repo_root()?.join("hue") } else { app.path().resource_dir().ok()?.join("hue") };
    let script = dir.join("hue_service.py");
    if script.exists() {
        Some(script)
    } else {
        eprintln!("[hue] no encontrado: {}", script.display());
        None
    }
}

#[tauri::command]
fn hue_enable(hue: State<Arc<Hue>>, enabled: bool) {
    hue.set_enabled(enabled);
}

#[tauri::command]
fn hue_get(hue: State<Arc<Hue>>) -> Value {
    hue.snapshot()
}

/// Asíncrono: escribe en el stdin del servicio y no debe bloquear el hilo principal
#[tauri::command]
async fn hue_command(app: AppHandle, command: Value) -> bool {
    app.state::<Arc<Hue>>().command(&command)
}

/// Foco elegido en Configuración (null = el de MY_DOCK_HUE_ADDRESS). false si no es válido
#[tauri::command]
fn hue_set_address(hue: State<Arc<Hue>>, address: Option<String>) -> bool {
    hue.set_address(address.as_deref())
}

/// Busca los focos cercanos: tarda unos segundos, así que va fuera del hilo principal
#[tauri::command]
async fn hue_scan(app: AppHandle) -> Value {
    let hue = Arc::clone(&app.state::<Arc<Hue>>());
    tauri::async_runtime::spawn_blocking(move || hue.scan())
        .await
        .unwrap_or_else(|_| json!({ "ok": false, "devices": [], "error": "La búsqueda falló" }))
}

// --- Capa de la ventana ---------------------------------------------------------------------------

/// Islas de la UI (useIslandBounds): si la ventana activa las tapa, el dock se pone detrás
#[tauri::command]
fn set_islands(window: WebviewWindow, layer: State<Arc<WindowLayer>>, rects: Value) {
    // La barra de tareas tiene su propia capa (taskbar.rs)
    if window.label() == DOCK {
        layer.set_islands(&rects);
    }
}

// --- Barra de tareas propia ----------------------------------------------------------------------

/// Asíncronos todos: el hilo principal nunca espera al candado de la barra (ver taskbar.rs)
#[tauri::command]
async fn taskbar_get(app: AppHandle) -> Value {
    app.state::<Arc<Taskbar>>().state()
}

/// Asíncrono: puede crear o cerrar la ventana de la barra, y eso no se hace desde el hilo principal
#[tauri::command]
async fn taskbar_set(app: AppHandle, patch: Value) -> Value {
    app.state::<Arc<Taskbar>>().update(&patch)
}

/// Grosor de la barra en píxeles CSS (lo que se reserva para que no la tapen las ventanas)
#[tauri::command]
async fn taskbar_reserve(app: AppHandle, thickness: f64) {
    app.state::<Arc<Taskbar>>().set_reserve(thickness);
}

/// Botones de la barra de tareas que son atajos de Windows: start | search | desktop. Con el
/// buscador del dock en lugar del de Windows, Inicio y Buscar abren el del dock: así no sale el
/// menú Inicio (con su búsqueda) encima de la barra. Ctrl+Esc, o «Menú Inicio de Windows» en el
/// buscador, siguen abriéndolo
#[tauri::command]
async fn taskbar_press(app: AppHandle, window: WebviewWindow, action: String) -> bool {
    if (action == "search" || action == "start") && app.state::<Arc<Search>>().replaces_windows() {
        // Desde la barra del monitor principal, encima de ella; desde la de otro monitor, en el dock
        if window.label() == desk::LABEL {
            on_shortcut(&app, "palette");
        } else {
            shortcut_in_dock(&app, "palette");
        }
        return true;
    }
    app.state::<Arc<Taskbar>>().press(&action)
}

/// La barra de Windows asoma con la bandeja (tray) o el calendario del reloj (clock)
#[tauri::command]
async fn taskbar_peek(app: AppHandle, what: String) -> bool {
    app.state::<Arc<Taskbar>>().peek(&what)
}

/// Batería del equipo para la barra de tareas
#[tauri::command]
fn system_battery() -> Value {
    taskbar::battery()
}

// --- Ventana del escritorio (desk.rs) ------------------------------------------------------------

/// Dónde va cada parte en la ventana (luego llega con "desk:layout"). Asíncronos: el hilo
/// principal nunca espera al candado de la ventana del escritorio
#[tauri::command]
async fn desk_layout(app: AppHandle) -> Value {
    app.state::<Arc<Desk>>().layout()
}

/// Las ventanas que se ven en su monitor, para esconder los widgets que pisan (luego llegan con
/// "desk:windows")
#[tauri::command]
async fn desk_windows(app: AppHandle) -> Value {
    app.state::<Arc<Desk>>().windows()
}

// --- Barra superior (topbar.rs), ajustes rápidos (quick.rs) y fondo (wallpaper.rs) ----------------

/// Fuera del hilo principal y de los de async (COM y WinRT esperan)
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static, fallback: T) -> T {
    tauri::async_runtime::spawn_blocking(work).await.unwrap_or(fallback)
}

#[tauri::command]
async fn topbar_get(app: AppHandle) -> Value {
    app.state::<Arc<TopBar>>().state()
}

/// Asíncrono: el hilo principal nunca espera al candado de la barra
#[tauri::command]
async fn topbar_set(app: AppHandle, patch: Value) -> Value {
    app.state::<Arc<TopBar>>().update(&patch)
}

/// Alto de la barra en píxeles CSS (lo que se reserva para que no la tapen las ventanas)
#[tauri::command]
async fn topbar_reserve(app: AppHandle, thickness: f64) {
    app.state::<Arc<TopBar>>().set_reserve(thickness);
}

/// El teclado, los escritorios y la red ahora (luego llegan con "topbar:status")
#[tauri::command]
async fn topbar_status(app: AppHandle) -> Value {
    let topbar = Arc::clone(&app.state::<Arc<TopBar>>());
    blocking(move || topbar.status(), Value::Null).await
}

/// Botones de la barra: search (el buscador del dock), overview (la vista de tareas), desktop (ir
/// al escritorio `index`, desde 0) y desktop-new
#[tauri::command]
async fn topbar_action(app: AppHandle, action: String, index: Option<usize>) -> bool {
    match action.as_str() {
        "search" => {
            on_shortcut(&app, "palette");
            true
        }
        "overview" => {
            quick::overview();
            true
        }
        "desktop" => index.is_some_and(quick::switch_desktop),
        "desktop-new" => {
            quick::new_desktop();
            true
        }
        _ => false,
    }
}

/// Otro idioma del teclado (uno de los instalados) para la ventana activa
#[tauri::command]
async fn quick_keyboard_set(id: String) -> bool {
    quick::set_keyboard(&id)
}

#[tauri::command]
async fn quick_radios() -> Value {
    blocking(quick::radios, json!({ "wifi": null, "bluetooth": null })).await
}

/// Enciende o apaga el Wi-Fi o el Bluetooth (kind: wifi | bluetooth)
#[tauri::command]
async fn quick_radio_set(kind: String, on: bool) -> bool {
    blocking(move || quick::set_radio(&kind, on), false).await
}

/// Salidas y entradas de audio, con la predeterminada, y el micrófono
#[tauri::command]
async fn quick_audio() -> Value {
    blocking(quick::audio, json!({ "output": [], "input": [], "mic": null })).await
}

/// Otra salida o entrada predeterminada (una de las de quick_audio)
#[tauri::command]
async fn quick_audio_default(id: String) -> bool {
    blocking(move || quick::set_default_device(&id), false).await
}

/// Nivel (0-100) o silencio del micrófono
#[tauri::command]
async fn quick_mic(level: Option<f64>, muted: Option<bool>) -> bool {
    blocking(move || quick::set_microphone(level, muted), false).await
}

/// ¿Windows está en modo oscuro?
#[tauri::command]
async fn quick_dark_get() -> bool {
    quick::dark_mode()
}

#[tauri::command]
async fn quick_dark_set(on: bool) -> bool {
    blocking(move || quick::set_dark_mode(on), false).await
}

/// El fondo de pantalla de cada monitor para el tema Vidrio Esmerilado. `fresh`: volver a dibujarlo
/// (al elegir el tema)
#[tauri::command]
async fn wallpaper_get(app: AppHandle, fresh: bool) -> Value {
    let wallpaper = Arc::clone(&app.state::<Arc<Wallpaper>>());
    blocking(move || wallpaper.get(fresh), Value::Null).await
}

/// Con otro tema ya no hace falta
#[tauri::command]
fn wallpaper_release(wallpaper: State<Arc<Wallpaper>>) {
    wallpaper.release();
}

fn wallpaper_response(app: &AppHandle, path: &str) -> Response<Vec<u8>> {
    let image = path.trim_start_matches('/').parse::<u32>().ok().and_then(|id| app.try_state::<Arc<Wallpaper>>()?.image(id));
    match image {
        Some(jpeg) => Response::builder()
            .header(header::CONTENT_TYPE, "image/jpeg")
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(jpeg.as_ref().clone())
            .unwrap(),
        None => Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

/// Apps fijadas en la barra de Windows, para importarlas (sus accesos directos)
#[tauri::command]
async fn apps_windows_pins(app: AppHandle) -> Value {
    apps_module(&app).windows_pins().await
}

/// La barra de tareas abre la configuración del dock (en su ventana, que es donde vive el panel)
/// La Configuración en una página (desde la barra de tareas o los widgets): su ventana
#[tauri::command]
async fn dock_open_panel(app: AppHandle, section: Option<String>) {
    settings_window::open(&app, section);
}

/// La ventana de Configuración (settings_window.rs), en esa página. Asíncrono: puede crearla
#[tauri::command]
async fn settings_open(app: AppHandle, section: Option<String>) {
    settings_window::open(&app, section);
}

/// La página de Configuración ya se pintó: se enseña su ventana (con la barra de título clara u
/// oscura, como el tema) y recibe la página a la que iba
#[tauri::command]
fn settings_ready(window: WebviewWindow, dark: bool) -> Option<String> {
    settings_window::ready(&window, dark)
}

#[tauri::command]
fn settings_close(app: AppHandle) {
    settings_window::close(&app);
}

/// Los widgets del escritorio (desktop_widgets.rs): encendidos en una esquina ("right" o "left")
/// o apagados. Asíncrono: el hilo principal nunca espera a sus candados
#[tauri::command]
async fn widgets_set(app: AppHandle, enabled: bool, corner: String) {
    let corner = enabled.then(|| desktop_widgets::Corner::parse(&corner));
    app.state::<Arc<DesktopWidgets>>().set(corner);
}

// --- Atajos globales ---------------------------------------------------------------------------

#[tauri::command]
fn shortcuts_set(app: AppHandle, shortcuts: State<Arc<Shortcuts>>, map: Value) -> Value {
    shortcuts.set(&app, &map)
}

#[tauri::command]
fn shortcuts_suspend(app: AppHandle, shortcuts: State<Arc<Shortcuts>>, search: State<Arc<Search>>, value: bool) -> Value {
    // Grabando un atajo, la tecla Windows tampoco abre el buscador
    search.suspend(value);
    shortcuts.suspend(&app, value)
}

// --- Buscador (src-tauri/src/search.rs) ------------------------------------------------------------

#[tauri::command]
fn search_get(search: State<Arc<Search>>) -> Value {
    search.state()
}

#[tauri::command]
fn search_set(search: State<Arc<Search>>, patch: Value) -> Value {
    search.set(&patch)
}

/// Añadir una carpeta donde buscar archivos (diálogo de Windows)
#[tauri::command]
async fn search_pick_folder(app: AppHandle, window: WebviewWindow) -> Value {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_title("Buscar también en esta carpeta").set_parent(&window).pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    let search = app.state::<Arc<Search>>().inner().clone();
    match rx.await.ok().flatten().and_then(|f| f.into_path().ok()) {
        Some(folder) if folder.is_dir() => search.add_folder(&folder),
        _ => search.state(),
    }
}

/// Archivos y programas del índice propio que casan (en otro hilo: con muchos tarda unos ms)
#[tauri::command]
async fn search_query(app: AppHandle, query: String) -> Value {
    let search = app.state::<Arc<Search>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || search.query(&query)).await.unwrap_or(Value::Null)
}

/// Al abrir el buscador: rehace el índice si ya tiene un rato (o siempre, con force)
#[tauri::command]
fn search_refresh(search: State<Arc<Search>>, force: bool) {
    search.refresh(force);
}

/// Un archivo o carpeta: open | reveal | openwith | admin
#[tauri::command]
async fn search_open(path: String, how: String) -> bool {
    search::open(&path, &how)
}

/// Tus gastos en CSV (src-tauri/src/expenses.rs): Windows pregunta dónde, en Descargas y con el
/// nombre propuesto. La ruta guardada, o null si cancelas
#[tauri::command]
async fn expenses_save_csv(app: AppHandle, window: WebviewWindow, name: String, csv: String) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Guardar tus gastos")
        .set_file_name(expenses::file_name(&name))
        .add_filter("CSV (Excel)", &["csv"])
        .set_parent(&window);
    if let Ok(dir) = app.path().download_dir() {
        dialog = dialog.set_directory(dir);
    }
    dialog.save_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let mut path = path.into_path().map_err(|err| err.to_string())?;
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("csv")) {
        path.set_extension("csv");
    }
    expenses::write_csv(&path, &csv).map_err(|err| err.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Una app instalada: info | admin | reveal
#[tauri::command]
async fn search_app(id: String, how: String) -> Value {
    search::app(&id, &how)
}

/// Comandos de Windows y páginas de su Configuración
#[tauri::command]
async fn search_system(action: String) -> bool {
    search::system(&action)
}

/// Icono de Windows de un archivo o programa que existe (el del Excel para un .xlsx)
#[tauri::command]
async fn search_icon(app: AppHandle, path: String) -> Value {
    if !open_with::sound(&path) || !Path::new(&path).exists() {
        return Value::Null;
    }
    apps_module(&app).file_icon(&path).await
}

/// Al pulsar un atajo el dock toma el foco, para que Escape funcione; la UI lo devuelve si la
/// acción no lo necesita. Si estaba oculto
/// desde la bandeja, vuelve a verse: si no, el atajo no haría nada visible
fn on_shortcut(app: &AppHandle, action: &str) {
    if action == "palette" {
        if let Some(desk) = palette_window(app) {
            take_focus(&desk, &app.state::<PreviousForeground>());
            let _ = app.emit_to(desk::LABEL, "dock:shortcut", action);
            return;
        }
    }
    shortcut_in_dock(app, action);
}

/// Dónde sale el buscador: encima de la barra de tareas, en la ventana del escritorio (el monitor
/// principal), como el de Windows. En el dock (el otro monitor) si esa ventana no está o si en el
/// principal hay una app o un juego en pantalla completa: así no sale encima de lo que ves
fn palette_window(app: &AppHandle) -> Option<WebviewWindow> {
    let window = app.get_webview_window(desk::LABEL)?;
    let monitors = display::monitors();
    let primary = desk::target(&monitors)?;
    if taskbar::fullscreen_on(&primary.bounds, std::process::id()) {
        println!("[buscador] pantalla completa en el monitor principal: se abre en el dock");
        return None;
    }
    Some(window)
}

/// El atajo, en el dock
fn shortcut_in_dock(app: &AppHandle, action: &str) {
    set_dock_hidden(app, false);
    if let Some(window) = app.get_webview_window(DOCK) {
        take_focus(&window, &app.state::<PreviousForeground>());
    }
    let _ = app.emit_to(DOCK, "dock:shortcut", action);
}

// --- Bandeja del sistema ---------------------------------------------------------------------------

/// Variable con la que "Reiniciar" lanza la instancia nueva: toma el relevo de esta
const RESTART_ENV: &str = "MY_DOCK_RESTART";

/// Oculta o muestra el dock a mano y lo refleja en el menú de la bandeja
fn set_dock_hidden(app: &AppHandle, hidden: bool) {
    let Some(display) = app.try_state::<Arc<Display>>() else { return };
    display.set_user_hidden(hidden);
    if let Some(tray) = app.try_state::<tray::Tray>() {
        tray.set_hidden(hidden);
    }
}

fn on_tray(app: &AppHandle, action: tray::Action) {
    match action {
        tray::Action::ToggleDock => {
            let hidden = app.try_state::<Arc<Display>>().is_some_and(|d| d.user_hidden());
            set_dock_hidden(app, !hidden);
        }
        tray::Action::Settings => {
            set_dock_hidden(app, false);
            if let Some(window) = app.get_webview_window(DOCK) {
                take_focus(&window, &app.state::<PreviousForeground>());
            }
            let _ = app.emit_to(DOCK, "dock:tray", "settings");
        }
        // En desarrollo, la instancia nueva quedaría fuera de `tauri dev`, que al cerrarse esta
        // terminaría y apagaría Vite: se recarga la UI
        tray::Action::Restart if tauri::is_dev() => {
            if let Some(window) = app.get_webview_window(DOCK) {
                let _ = window.reload();
            }
        }
        // Lanza otra instancia que pide a esta que se cierre (el mismo relevo de desarrollo):
        // así no hay un momento con dos docks ni una nueva que se cierre por encontrar esta
        tray::Action::Restart => {
            let spawned = std::env::current_exe().and_then(|exe| {
                Command::new(exe).args(std::env::args_os().skip(1)).env(RESTART_ENV, "1").spawn()
            });
            if let Err(err) = spawned {
                eprintln!("[dock] no se pudo reiniciar: {err}");
            }
        }
        tray::Action::Quit => app.exit(0),
    }
}

// --- Ventana ---------------------------------------------------------------------------------

/// Crea la ventana del dock en el monitor que diga display.rs (oculta si el elegido no está y el
/// ajuste pide esperar a que vuelva)
fn create_dock(app: &AppHandle, display: &Display) -> tauri::Result<WebviewWindow> {
    let initial = display.initial();

    let builder = WebviewWindowBuilder::new(app, DOCK, WebviewUrl::App("index.html".into()))
        .title("My Dock")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // WS_EX_NOACTIVATE: hacer clic en el dock no le quita el foco a la app activa
        .focusable(false)
        // Visible desde el principio pero con SW_SHOWNOACTIVATE (equivale a showInactive).
        // Es transparente y nace ignorando el ratón, así que no se nota antes de que cargue la UI.
        .focused(false)
        .visible(!initial.hidden);

    let window = builder.build()?;
    let _ = window.set_ignore_cursor_events(true);

    // En píxeles físicos: con monitores de distinta escala la posición lógica puede caer mal
    if let Some(area) = initial.area {
        let _ = window.set_position(PhysicalPosition::new(area.x, area.y));
        let _ = window.set_size(PhysicalSize::new(area.width.max(1) as u32, area.height.max(1) as u32));
        println!("[dock] {}x{} en ({}, {}){}", area.width, area.height, area.x, area.y, if initial.hidden { ", oculto" } else { "" });
    }

    Ok(window)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Antes que nada: si ya hay un dock abierto, esta instancia se cierra (o, en desarrollo o al
    // reiniciar desde la bandeja, lo releva)
    let takeover = tauri::is_dev() || std::env::var_os(RESTART_ENV).is_some();
    if let single_instance::Outcome::Exit(code) = single_instance::acquire(takeover) {
        std::process::exit(code);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(HitRegions::default()))
        .manage(PreviousForeground::default())
        // Leer la portada del disco fuera del hilo principal
        .register_asynchronous_uri_scheme_protocol(games::COVER_SCHEME, |ctx, request, responder| {
            if !own_view(ctx.webview_label()) {
                return responder.respond(forbidden());
            }
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(cover_response(&app, &path)));
        })
        // Miniaturas de las imágenes compartidas con el teléfono (decodificarlas lleva su tiempo)
        .register_asynchronous_uri_scheme_protocol(share::SCHEME, |ctx, request, responder| {
            if !own_view(ctx.webview_label()) {
                return responder.respond(forbidden());
            }
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(share_preview_response(&app, &path)));
        })
        // El fondo de pantalla para el tema Vidrio Esmerilado (wallpaper.rs)
        .register_uri_scheme_protocol(wallpaper::SCHEME, |ctx, request| {
            if !own_view(ctx.webview_label()) {
                return forbidden();
            }
            wallpaper_response(ctx.app_handle(), request.uri().path())
        })
        // La UI lee los ajustes con un XHR síncrono a http://dockstore.localhost/ antes de arrancar
        .register_uri_scheme_protocol("dockstore", |ctx, _request| {
            if !own_view(ctx.webview_label()) {
                eprintln!("[store] {} no es una ventana del dock: no lee los ajustes", ctx.webview_label());
                return forbidden();
            }
            let body = ctx
                .app_handle()
                .try_state::<Arc<Store>>()
                .map(|s| s.snapshot_json())
                .unwrap_or_else(|| "{}".into());
            println!("[store] la UI leyó los ajustes ({} bytes)", body.len());
            Response::builder()
                .header(header::CONTENT_TYPE, "application/json")
                // En desarrollo la UI viene de http://127.0.0.1:5173, otro origen
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(body.into_bytes())
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![
            store_set,
            store_remove,
            set_hit_regions,
            request_focus,
            media_command,
            media_get,
            media_timeline_get,
            media_privacy_get,
            notifications_info,
            notifications_remove,
            remote_info,
            remote_regenerate_token,
            remote_allow_firewall,
            share_get,
            share_set,
            share_pick_folder,
            share_add_files,
            share_add_clipboard,
            share_remove,
            share_open,
            deck_get,
            deck_set,
            deck_save,
            deck_remove,
            deck_move,
            deck_try,
            deck_pick,
            alert::alert_show,
            alert::alert_next,
            alert::alert_action,
            alert::alert_alive,
            alert::alert_retire,
            camera::camera_config,
            camera::camera_save,
            camera::camera_clear,
            camera::camera_snapshot,
            mercadolibre::ml_session,
            mercadolibre::ml_login,
            mercadolibre::ml_logout,
            mercadolibre::ml_remember,
            mercadolibre::ml_map_open,
            mercadolibre::ml_map_move,
            mercadolibre::ml_map_close,
            mercadolibre::ml_purchases,
            open_app,
            open_settings,
            register_helper_identity,
            apps_list,
            apps_icon,
            apps_pick_file,
            apps_launch,
            apps_watch,
            apps_activate,
            apps_windows,
            thumbnails_set,
            tray_icons_list,
            apps_open_files,
            apps_pin_files,
            tray_icons_click,
            recycle_bin_full,
            recycle_bin_icons,
            apps_window,
            apps_pin_window,
            clipboard_list,
            clipboard_enable,
            clipboard_copy,
            clipboard_paste,
            clipboard_pin,
            clipboard_remove,
            clipboard_clear,
            accent_get,
            login_get,
            login_set,
            calendar_fetch,
            web_search,
            open_link,
            shortcuts_set,
            shortcuts_suspend,
            search_get,
            search_set,
            search_pick_folder,
            search_query,
            search_refresh,
            search_open,
            expenses_save_csv,
            search_app,
            search_system,
            search_icon,
            display_get,
            display_set,
            set_islands,
            taskbar_get,
            taskbar_set,
            taskbar_reserve,
            taskbar_press,
            taskbar_peek,
            system_battery,
            desk_layout,
            desk_windows,
            topbar_get,
            topbar_set,
            topbar_reserve,
            topbar_status,
            topbar_action,
            quick_keyboard_set,
            quick_radios,
            quick_radio_set,
            quick_audio,
            quick_audio_default,
            quick_mic,
            quick_dark_get,
            quick_dark_set,
            wallpaper_get,
            wallpaper_release,
            apps_windows_pins,
            dock_open_panel,
            settings_open,
            settings_ready,
            settings_close,
            widgets_set,
            games_list,
            games_launch,
            game_mode_get,
            game_mode_set,
            hue_enable,
            hue_get,
            hue_command,
            hue_set_address,
            hue_scan,
            updater_get,
            updater_check,
            updater_install,
            ai_api_info,
            ai_api_set,
            ai_api_regenerate,
            ai_api_publish,
            ai_api_preview,
            ai_notify_result,
            ai_script_get,
            ai_script_run,
            ai_script_stop,
            ai_script_set,
            ai_script_pick,
            ai_script_create,
            ai_script_open,
            processes_top,
            saver_get,
            saver_set,
            saver_show,
            saver_hide,
            saver_info
        ])
        .setup(|app| {
            let app_data = app.path().data_dir()?;
            app.manage(Store::open(&app_data));
            let handle = app.handle().clone();
            app.manage(Updater::new(move || shutdown_services(&handle)));

            // Antes que la ventana, y los módulos se suscriben antes de arrancar el proceso:
            // así no se pierde ningún mensaje inicial
            let helper = Helper::new(helper_path(app.handle()));
            let apps = apps::start(app.handle().clone(), &helper);
            let media = media::start(app.handle().clone(), &helper, Arc::clone(&apps));
            let notifications = notifications::start(app.handle().clone(), &helper, &app_data);
            let clipboard = clipboard::start(app.handle().clone(), &helper);
            let layer = window_layer::start(&helper, window_layer::Mode::Islands);
            let games = games::start(Arc::clone(&apps));
            // La ventana del escritorio: la barra superior, los widgets y la barra de tareas
            // principal dicen ahí dónde va cada uno
            let desk = desk::start(app.handle().clone(), &helper);
            let handle = app.handle().clone();
            let taskbar = taskbar::start(app.handle().clone(), &helper, Arc::clone(&desk), &app_data, move |state| {
                let _ = handle.emit("dock:taskbar", state);
            });
            // La barra de tareas esconde lo que repite la superior si están en el mismo monitor
            let handle = app.handle().clone();
            let topbar = topbar::start(app.handle().clone(), Arc::clone(&desk), &app_data, move |state| {
                emit_own(&handle, "dock:topbar", state);
            });
            let handle = app.handle().clone();
            let game_mode = game_mode::start(&helper, Arc::clone(&games), move |state| {
                let _ = handle.emit_to(DOCK, "dock:game-mode", state);
            });
            // Los enciende el dock al cargar sus ajustes (widgets_set)
            let desktop_widgets = desktop_widgets::start(Arc::clone(&desk));
            helper.start();
            app.manage(desktop_widgets);
            app.manage(Arc::clone(&desk));
            app.manage(helper);
            app.manage(media);
            app.manage(notifications);
            app.manage(games);
            app.manage(game_mode);
            app.manage(apps);
            app.manage(clipboard);
            app.manage(accent::start(app.handle().clone()));
            let handle = app.handle().clone();
            app.manage(Wallpaper::new(move |state| emit_own(&handle, "dock:wallpaper", state)));

            let handle = app.handle().clone();
            let scenes = paths::data_file(&app_data, "hue-scenes.json");
            // También la usa el teléfono, a través del servidor de remote.rs (GET y POST /hue)
            // Al dock y a la barra superior (su botón de la luz)
            let hue = Hue::new(hue::python_candidates(), hue_script(app.handle()), scenes, move |event, payload| {
                let _ = handle.emit_filter(event, payload, |target| match target {
                    EventTarget::WebviewWindow { label } | EventTarget::Webview { label } | EventTarget::Window { label } => {
                        label == DOCK || label == desk::LABEL
                    }
                    _ => false,
                });
            });
            app.manage(Arc::clone(&hue));
            single_instance::watch_takeover(app.handle().clone());
            app.handle().plugin(tauri_plugin_dialog::init())?;

            // Lo que llega del teléfono: por defecto, las imágenes en Imágenes\My Dock y el resto en
            // Descargas\My Dock
            let pictures = app.path().picture_dir().unwrap_or_else(|_| app_data.clone());
            let downloads = app.path().download_dir().unwrap_or_else(|_| app_data.clone());
            let (changed, notify) = (app.handle().clone(), app.handle().clone());
            let share = Share::new(
                &app_data,
                share::Folders { images: pictures.join("My Dock"), files: downloads.join("My Dock") },
                move |state| {
                    emit_views(&changed, "dock:share", state);
                },
                move |n| notifications::push(&notify, &n),
            );
            let deck = Deck::new(&app_data, deck::System::new(app.handle().clone(), deck_dock));
            let handle = app.handle().clone();
            app.manage(remote::start(&app_data, Arc::clone(&share), Arc::clone(&deck), hue, move |n| notifications::push(&handle, &n)));
            // La IA local: lee el estado y manda avisos, que decide el dock (useAiNotifications).
            // Su script lo ejecuta el botón de la barra superior: lo que mande mientras corre lo
            // pidió el usuario (`requested`) y lo que contestó vuelve al script para enseñarlo
            let processes = Arc::new(processes::Processes::default());
            let requested = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let (ai, answered) = (app.handle().clone(), app.handle().clone());
            app.manage(ai_api::start(
                &app_data,
                Arc::clone(&processes),
                Arc::clone(&requested),
                move |n| {
                    let _ = ai.emit_to(DOCK, "dock:ai-notification", n);
                },
                move |notice| {
                    if let Some(script) = answered.try_state::<Arc<ai_script::AiScript>>() {
                        script.record(notice);
                    }
                },
            ));
            let script_changed = app.handle().clone();
            app.manage(ai_script::AiScript::new(&app_data, requested, move |state| emit_own(&script_changed, "ai-script:state", state)));
            app.manage(processes);
            app.manage(screensaver::start(app.handle().clone(), &app_data));
            app.manage(share);
            app.manage(deck);
            app.manage(alert::Alerts::default());
            app.manage(settings_window::SettingsWindow::default());
            app.manage(camera::Camera::new(paths::data_file(&app_data, "camera.json")));
            // Tu sesión de Mercado Libre, en un perfil de WebView2 aparte (no el de las ventanas del dock)
            let ml_profile = app.path().app_local_data_dir()?.join("mercadolibre");
            app.manage(mercadolibre::MercadoLibre::new(paths::data_file(&app_data, "mercadolibre.json"), ml_profile));
            app.handle().plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
            app.manage(Arc::new(Shortcuts::new(on_shortcut)));
            // Las carpetas de siempre, con el nombre con que las enseña el Explorador
            let known = [
                (app.path().desktop_dir(), "Escritorio"),
                (app.path().document_dir(), "Documentos"),
                (app.path().download_dir(), "Descargas"),
                (app.path().picture_dir(), "Imágenes"),
                (app.path().video_dir(), "Vídeos"),
                (app.path().audio_dir(), "Música"),
            ]
            .into_iter()
            .filter_map(|(path, name)| Some(search::KnownFolder { path: path.ok()?, name }))
            .collect();
            let (open, changed) = (app.handle().clone(), app.handle().clone());
            app.manage(Search::start(
                &app_data,
                known,
                move || on_shortcut(&open, "palette"),
                move |state| {
                    emit_search(&changed, state);
                },
            ));
            app.manage(WindowListUsers::default());
            app.manage(thumbnails::Thumbnails::default());
            app.manage(Arc::new(tray_icons::TrayIcons::default()));
            register_test_shortcut(app.handle());

            let handle = app.handle().clone();
            let display = display::start(&app_data, move |state| {
                emit_views(&handle, "dock:display", state);
            });
            let window = create_dock(app.handle(), &display)?;
            display.attach(window.clone());
            app.manage(display);
            layer.attach(window.clone());
            app.manage(layer);
            app.manage(tray::create(app.handle(), on_tray)?);

            // Al perder el foco vuelve a ser no focusable
            let w = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Focused(false) = event {
                    let _ = w.set_focusable(false);
                }
            });

            click_through::start(window, app.state::<Arc<HitRegions>>().inner().clone(), false);
            // Después del dock: crea la ventana del escritorio cuando tenga algo que enseñar y, si
            // está activada, la barra de tareas (y oculta la de Windows)
            desk.attach();
            taskbar.attach();
            app.manage(taskbar);
            topbar.attach();
            app.manage(topbar);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("no se pudo crear la app de Tauri")
        .run(|app, event| {
            // Una ventana cerrada no llega a avisar de que deja de vigilar apps ni la lista de ventanas
            if let RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } = &event {
                if let Some(apps) = app.try_state::<Arc<Apps>>() {
                    apps.forget_watch(label);
                }
                if let Some(media) = app.try_state::<Arc<Media>>() {
                    media.forget(label);
                }
                if mercadolibre::is_ours(label) {
                    mercadolibre::forget(app, label);
                }
                if alert::is_alert(label) {
                    alert::forget(app, label);
                    if let Some(regions) = app.try_state::<Arc<HitRegions>>() {
                        regions.forget(label);
                    }
                }
                if label == desk::LABEL {
                    if let Some(desk) = app.try_state::<Arc<Desk>>() {
                        desk.closed();
                    }
                }
                if screensaver::is_saver(label) {
                    if let Some(saver) = app.try_state::<Arc<screensaver::Screensaver>>() {
                        saver.closed(label);
                    }
                }
                // La del escritorio también lleva una barra de tareas
                if taskbar::is_bar(label) || label == desk::LABEL {
                    use_window_list(app, label, false);
                    if let Some(thumbnails) = app.try_state::<thumbnails::Thumbnails>() {
                        thumbnails.forget(label);
                    }
                    // Si se vuelve a crear, que no herede las zonas de la anterior
                    if let Some(regions) = app.try_state::<Arc<HitRegions>>() {
                        regions.forget(label);
                    }
                }
            }
            if let RunEvent::Exit = event {
                shutdown_services(app);
            }
        });
}
