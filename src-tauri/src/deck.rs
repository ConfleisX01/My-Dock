//! Botones del teléfono: una botonera en la página del teléfono, como un Stream Deck. Cada botón
//! hace algo en la PC: una combinación de teclas, multimedia, abrir una app, una web o un archivo,
//! escribir un texto o una función del dock.
//!
//! Los botones se crean en Configuración › Teléfono y se guardan aquí (<datos>/phone-deck.json).
//! El teléfono solo dice qué botón pulsó, nunca qué hacer: con el token se puede pulsar lo que
//! esté configurado en la PC, nada más. Viene desactivado.
//!
//!   GET  /deck              -> { enabled, columns, background, keys, rev,
//!                                buttons: [{ id, label, icon, glyph, color, image }] }
//!                              (con ?rev=<rev>, 304 si no cambió nada)
//!   POST /deck/press/<id>   -> { ok, message } (con ?reply=text, una línea)
//!   GET  /deck/icon/<id>    -> PNG del icono (la CSP de la página solo admite imágenes del servidor)
//!
//! Los iconos son una selección de Lucide (deck-icons.json, sale de scripts/deck-icons.mjs): el
//! botón guarda su nombre y el teléfono recibe el dibujo (`glyph`). Los fondos y los estilos de
//! los botones están en deck-themes.css, que comparten la página y la vista previa de Configuración.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use tiny_http::{Method, Request, Response};

use crate::apps::{self, Apps};
use crate::keys;
use crate::media::Media;
use crate::paths;
use crate::remote::{h, query_param, respond_empty, respond_json};
use crate::share::{respond_error, respond_text, wants_text};

pub const MAX_BUTTONS: usize = 48;
const MAX_LABEL: usize = 24;
const MAX_ICON: usize = 12; // caracteres de un icono de texto (de antes de los iconos)
const MAX_NAME: usize = 80;
const MAX_TEXT: usize = 2000;
const MAX_TARGET: usize = 2048;
const MAX_IMAGE: usize = 256 * 1024; // la data URL entera
const COLUMNS: std::ops::RangeInclusive<u8> = 2..=6;
const DEFAULT_COLUMNS: u8 = 4;
/// Pulsaciones esperando a la vez (se ejecutan de una en una)
const MAX_PRESSES: usize = 4;
const PNG: &str = "data:image/png;base64,";
const DISABLED: &str = "Los botones del teléfono están desactivados en la PC";

/// Los iconos: nombre -> su dibujo ([[etiqueta SVG, atributos], ...], como en Lucide)
static GLYPHS: LazyLock<HashMap<String, Value>> = LazyLock::new(|| {
    let set: Value = serde_json::from_str(include_str!("deck-icons.json")).expect("deck-icons.json no es JSON");
    let icons = set["icons"].as_object().expect("deck-icons.json sin iconos");
    icons.iter().map(|(name, icon)| (name.clone(), icon["node"].clone())).collect()
});

fn glyph(name: &str) -> Option<&'static Value> {
    GLYPHS.get(name)
}

/// Los emojis que proponía Configuración antes de los iconos, con el icono que los cambia
const LEGACY_EMOJIS: &[(&str, &str)] = &[
    ("🎬", "clapperboard"), ("🎙", "mic"), ("🔇", "volume-x"), ("🔴", "circle-dot"), ("📸", "camera"),
    ("💬", "message-square"), ("👋", "hand"), ("⏯", "play"), ("⏮", "skip-back"), ("⏭", "skip-forward"),
    ("🔉", "volume-1"), ("🔊", "volume-2"), ("💡", "lightbulb"), ("🌙", "moon"), ("⏱", "timer"),
    ("🔒", "lock"), ("🌐", "globe"), ("📁", "folder"), ("🎮", "gamepad-2"), ("⭐", "star"),
    ("🙈", "eye-off"), ("⌨", "keyboard"),
];

/// Un emoji de los de antes pasa a su icono; lo demás se queda como está
fn migrate_icon(icon: &str) -> String {
    let bare = icon.trim_end_matches('\u{fe0f}');
    LEGACY_EMOJIS.iter().find(|(emoji, _)| *emoji == bare).map_or_else(|| icon.to_string(), |(_, name)| (*name).to_string())
}

/// Fondo de la botonera en el teléfono (deck-themes.css). Menos el clásico, todos son negro puro
/// (en una pantalla AMOLED, píxeles apagados) con algo de color
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Background {
    /// El gris oscuro del resto de la página
    #[default]
    Classic,
    Black,
    Aurora,
    Nebula,
    Sunset,
    Ocean,
    Grid,
}

/// Cómo se ven los botones (deck-themes.css)
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum KeyStyle {
    /// Rellenos de su color
    #[default]
    Solid,
    /// Translúcidos: dejan ver el fondo desenfocado
    Glass,
    /// Negros con el borde y el icono de su color, brillando
    Neon,
}

/// Lo que haya en `value`, si es un valor válido
fn parse<T: serde::de::DeserializeOwned>(value: &Value) -> Option<T> {
    serde_json::from_value(value.clone()).ok()
}

/// Multimedia: lo que entiende el módulo "media" del helper (media.rs)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MediaCommand {
    PlayPause,
    Next,
    Previous,
    VolumeUp,
    VolumeDown,
    Mute,
}

impl MediaCommand {
    fn helper(self) -> &'static str {
        match self {
            Self::PlayPause => "toggle",
            Self::Next => "next",
            Self::Previous => "previous",
            Self::VolumeUp => "volume +5",
            Self::VolumeDown => "volume -5",
            Self::Mute => "mute",
        }
    }
}

/// Funciones del dock (las resuelve lib.rs)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DockFunction {
    /// No molestar: activar o desactivar (lo hace la UI)
    Dnd,
    /// Temporizador: empezar, pausar o reanudar (lo hace la UI)
    Timer,
    /// Mostrar u ocultar el dock, como en la bandeja
    ToggleDock,
    /// Encender o apagar la luz Hue
    Light,
    /// Bloquear la PC
    Lock,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum Action {
    /// "Ctrl+Shift+F13" (keys.rs)
    Keys { keys: String },
    Media { command: MediaCommand },
    /// Como un clic en la barra de apps: la trae al frente si ya está abierta (o la minimiza si ya
    /// lo estaba); si no, la abre. `kind` "app" (AppsFolder) o "file" (ejecutable o acceso directo)
    App {
        kind: String,
        target: String,
        #[serde(default)]
        name: String,
    },
    /// Una web (http/https) en el navegador o un archivo o carpeta de la PC con su programa
    Open { target: String },
    /// Se escribe en la ventana activa; `enter`: pulsar Enter al final (enviar)
    Text {
        text: String,
        #[serde(default)]
        enter: bool,
    },
    Dock { function: DockFunction },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Button {
    pub id: String,
    #[serde(default)]
    pub label: String,
    /// Nombre de un icono de deck-icons.json (o, de antes, unas letras o un emoji)
    #[serde(default)]
    pub icon: String,
    /// "#rrggbb" o vacío (el color de las tarjetas)
    #[serde(default)]
    pub color: String,
    /// Icono de la app (data URL PNG); va antes que `icon`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    pub action: Action,
}

impl Button {
    /// Cómo se llama en las respuestas ("✓ Escena 1"): el nombre, o un icono de texto
    fn title(&self) -> &str {
        let text_icon = Some(self.icon.as_str()).filter(|icon| glyph(icon).is_none());
        [Some(self.label.as_str()), text_icon].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or("Hecho")
    }
}

#[derive(Clone, Debug)]
struct Config {
    enabled: bool,
    columns: u8,
    background: Background,
    keys: KeyStyle,
    buttons: Vec<Button>,
}

impl Default for Config {
    fn default() -> Self {
        Self { enabled: false, columns: DEFAULT_COLUMNS, background: Background::default(), keys: KeyStyle::default(), buttons: Vec::new() }
    }
}

// --- Validación --------------------------------------------------------------------------------

fn clean(text: &str, max: usize) -> String {
    let text: String = text.chars().filter(|c| !c.is_control()).collect();
    text.trim().chars().take(max).collect()
}

fn is_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn is_color(color: &str) -> bool {
    color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// El PNG de una data URL, si lo es y no es enorme
fn decode_png(data: &str) -> Option<Vec<u8>> {
    if data.len() > MAX_IMAGE {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.strip_prefix(PNG)?).ok()?;
    bytes.starts_with(b"\x89PNG\r\n\x1a\n").then_some(bytes)
}

/// Web con http(s) (se normaliza), o None
fn web_url(target: &str) -> Option<String> {
    let url = reqwest::Url::parse(target).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

/// Lo que abre un botón "Abrir": una web o la ruta completa de un archivo o carpeta.
/// "youtube.com" vale como https://youtube.com
fn open_target(raw: &str) -> Result<String, String> {
    let target = raw.trim();
    let invalid = || "Escribe una web (https://…) o la ruta completa de un archivo o carpeta (C:\\…)".to_string();
    if target.is_empty() || target.len() > MAX_TARGET || target.chars().any(char::is_control) {
        return Err(invalid());
    }
    if target.contains("://") {
        return web_url(target).ok_or_else(|| "Solo se abren webs con http:// o https://".to_string());
    }
    if Path::new(target).is_absolute() {
        return Ok(target.to_string());
    }
    let bare_domain = target.contains('.') && !target.contains(char::is_whitespace) && !target.contains('\\') && !target.starts_with('.');
    if bare_domain {
        return web_url(&format!("https://{target}")).ok_or_else(invalid);
    }
    Err(invalid())
}

fn sanitize_action(raw: &Value) -> Result<Action, String> {
    let action: Action = serde_json::from_value(raw.clone()).map_err(|_| "Elige qué hace el botón".to_string())?;
    Ok(match action {
        Action::Keys { keys } => Action::Keys { keys: keys::parse(&keys)?.text().to_string() },
        Action::App { kind, target, name } => {
            let target = target.trim().to_string();
            let found = match kind.as_str() {
                "app" => apps::is_app_id(&target),
                "file" => apps::is_launchable_file(Path::new(&target)),
                _ => false,
            };
            if !found {
                return Err("No se encontró esa app: elígela otra vez".into());
            }
            Action::App { kind, target, name: clean(&name, MAX_NAME) }
        }
        Action::Open { target } => Action::Open { target: open_target(&target)? },
        Action::Text { text, enter } => {
            let text = text.replace("\r\n", "\n");
            if text.trim().is_empty() {
                return Err("Escribe el texto que se va a escribir".into());
            }
            if text.chars().count() > MAX_TEXT {
                return Err(format!("El texto pasa de {MAX_TEXT} caracteres"));
            }
            Action::Text { text, enter }
        }
        other @ (Action::Media { .. } | Action::Dock { .. }) => other,
    })
}

/// Botón que llega de Configuración -> botón válido (sin id, uno nuevo)
fn sanitize_button(raw: &Value) -> Result<Button, String> {
    let label = clean(raw["label"].as_str().unwrap_or(""), MAX_LABEL);
    let icon = migrate_icon(&clean(raw["icon"].as_str().unwrap_or(""), usize::MAX));
    if glyph(&icon).is_none() && icon.chars().count() > MAX_ICON {
        return Err("Ese icono no existe: elige otro".into());
    }
    let color = raw["color"].as_str().filter(|c| is_color(c)).map(str::to_lowercase).unwrap_or_default();
    let image = match raw["image"].as_str().filter(|s| !s.is_empty()) {
        Some(data) => Some(decode_png(data).map(|_| data.to_string()).ok_or("La imagen del icono no es válida")?),
        None => None,
    };
    if label.is_empty() && icon.is_empty() && image.is_none() {
        return Err("Ponle un nombre o un icono".into());
    }
    let id = raw["id"].as_str().filter(|id| is_id(id)).map_or_else(|| uuid::Uuid::new_v4().to_string(), String::from);
    Ok(Button { id, label, icon, color, image, action: sanitize_action(&raw["action"])? })
}

/// El archivo guardado. Un botón que no se entiende (p. ej. de una versión más nueva) se salta
/// sin perder los demás
fn load(file: &Path) -> Config {
    let Ok(raw) = std::fs::read_to_string(file).map(|text| serde_json::from_str::<Value>(&text).unwrap_or(Value::Null)) else {
        return Config::default();
    };
    let mut buttons: Vec<Button> = Vec::new();
    for item in raw["buttons"].as_array().into_iter().flatten() {
        if let Ok(button) = serde_json::from_value::<Button>(item.clone())
            && is_id(&button.id)
            && !buttons.iter().any(|b| b.id == button.id)
            && buttons.len() < MAX_BUTTONS
        {
            buttons.push(Button { icon: migrate_icon(&button.icon), ..button });
        }
    }
    let columns = raw["columns"].as_u64().map_or(DEFAULT_COLUMNS, |c| c.clamp(2, 6) as u8);
    Config {
        enabled: raw["enabled"].as_bool().unwrap_or(false),
        columns,
        background: parse(&raw["background"]).unwrap_or_default(),
        keys: parse(&raw["keys"]).unwrap_or_default(),
        buttons,
    }
}

// --- Lo que hace cada botón en la PC -------------------------------------------------------------

/// Lo que los botones hacen en la PC (en las pruebas, uno que solo lo apunta)
pub trait Pc: Send + Sync {
    fn keys(&self, combo: &keys::Combo) -> Result<(), String>;
    fn text(&self, text: &str, enter: bool) -> Result<(), String>;
    fn media(&self, command: MediaCommand) -> Result<(), String>;
    fn app(&self, kind: &str, target: &str) -> Result<(), String>;
    fn open(&self, target: &str) -> Result<(), String>;
    fn dock(&self, function: DockFunction) -> Result<(), String>;
}

type DockHandler = Box<dyn Fn(&AppHandle, DockFunction) -> Result<(), String> + Send + Sync>;

/// La PC de verdad. Las funciones del dock las pone lib.rs
pub struct System {
    app: AppHandle,
    dock: DockHandler,
}

impl System {
    pub fn new(app: AppHandle, dock: impl Fn(&AppHandle, DockFunction) -> Result<(), String> + Send + Sync + 'static) -> Self {
        Self { app, dock: Box::new(dock) }
    }
}

impl Pc for System {
    fn keys(&self, combo: &keys::Combo) -> Result<(), String> {
        keys::press(combo)
    }

    fn text(&self, text: &str, enter: bool) -> Result<(), String> {
        keys::type_text(text, enter)
    }

    fn media(&self, command: MediaCommand) -> Result<(), String> {
        let media = self.app.try_state::<Arc<Media>>().ok_or("La música aún no está lista")?;
        media.send(command.helper());
        Ok(())
    }

    fn app(&self, kind: &str, target: &str) -> Result<(), String> {
        let apps = self.app.try_state::<Arc<Apps>>().map(|a| Arc::clone(&a)).ok_or("Las apps aún no están listas")?;
        let item = json!({ "kind": kind, "target": target });
        let result = tauri::async_runtime::block_on(async move { apps.activate(&item).await });
        if result["ok"] == true {
            Ok(())
        } else {
            Err(result["message"].as_str().unwrap_or("No se pudo abrir la app").to_string())
        }
    }

    fn open(&self, target: &str) -> Result<(), String> {
        let result = match web_url(target) {
            Some(url) => tauri_plugin_opener::open_url(url, None::<&str>),
            None if Path::new(target).exists() => tauri_plugin_opener::open_path(target, None::<&str>),
            None => return Err("Ese archivo o carpeta ya no existe".into()),
        };
        result.map_err(|err| format!("No se pudo abrir: {err}"))
    }

    fn dock(&self, function: DockFunction) -> Result<(), String> {
        (self.dock)(&self.app, function)
    }
}

// --- Botonera -------------------------------------------------------------------------------------

pub struct Deck {
    file: PathBuf,
    config: Mutex<Config>,
    /// Cambia con cada cambio de los botones: el teléfono no vuelve a bajarlos si sigue igual
    rev: AtomicU64,
    pc: Box<dyn Pc>,
    /// Una acción a la vez: dos combinaciones mezcladas dejarían teclas cruzadas
    running: Mutex<()>,
    presses: AtomicUsize,
}

impl Deck {
    pub fn new(app_data: &Path, pc: impl Pc + 'static) -> Arc<Self> {
        let file = paths::data_file(app_data, "phone-deck.json");
        Arc::new(Self {
            config: Mutex::new(load(&file)),
            file,
            // La hora de arranque: tras reiniciar el dock, el teléfono lo vuelve a pedir todo
            rev: AtomicU64::new(crate::notifications::now_ms()),
            pc: Box::new(pc),
            running: Mutex::new(()),
            presses: AtomicUsize::new(0),
        })
    }

    fn save(&self, config: &Config) {
        self.rev.fetch_add(1, Ordering::SeqCst);
        let json = json!({
            "enabled": config.enabled,
            "columns": config.columns,
            "background": config.background,
            "keys": config.keys,
            "buttons": config.buttons,
        });
        if let Err(err) = paths::write_atomic(&self.file, &serde_json::to_string_pretty(&json).unwrap()) {
            eprintln!("[botones] no se pudo guardar phone-deck.json: {err}");
        }
    }

    fn enabled(&self) -> bool {
        self.config.lock().unwrap().enabled
    }

    /// Para Configuración: { enabled, columns, background, keys, buttons (con su acción e imagen), max }
    pub fn state(&self) -> Value {
        let config = self.config.lock().unwrap();
        json!({
            "enabled": config.enabled,
            "columns": config.columns,
            "background": config.background,
            "keys": config.keys,
            "buttons": config.buttons,
            "max": MAX_BUTTONS,
        })
    }

    /// { enabled?, columns?, background?, keys? } (lo que no se entiende, se ignora)
    pub fn update(&self, patch: &Value) -> Value {
        {
            let mut config = self.config.lock().unwrap();
            if let Some(enabled) = patch["enabled"].as_bool() {
                config.enabled = enabled;
            }
            if let Some(columns) = patch["columns"].as_u64() {
                config.columns = columns.clamp(u64::from(*COLUMNS.start()), u64::from(*COLUMNS.end())) as u8;
            }
            if let Some(background) = parse(&patch["background"]) {
                config.background = background;
            }
            if let Some(keys) = parse(&patch["keys"]) {
                config.keys = keys;
            }
            self.save(&config);
        }
        self.state()
    }

    /// Crea o cambia un botón (por su id). Ok(id)
    pub fn save_button(&self, raw: &Value) -> Result<String, String> {
        let button = sanitize_button(raw)?;
        let id = button.id.clone();
        let mut config = self.config.lock().unwrap();
        match config.buttons.iter().position(|b| b.id == button.id) {
            Some(i) => config.buttons[i] = button,
            None if config.buttons.len() >= MAX_BUTTONS => return Err(format!("Caben {MAX_BUTTONS} botones como mucho")),
            None => config.buttons.push(button),
        }
        self.save(&config);
        Ok(id)
    }

    pub fn remove_button(&self, id: &str) -> Value {
        {
            let mut config = self.config.lock().unwrap();
            config.buttons.retain(|b| b.id != id);
            self.save(&config);
        }
        self.state()
    }

    /// Lo lleva a la posición `index` (o al final)
    pub fn move_button(&self, id: &str, index: usize) -> Value {
        {
            let mut config = self.config.lock().unwrap();
            if let Some(from) = config.buttons.iter().position(|b| b.id == id) {
                let button = config.buttons.remove(from);
                let to = index.min(config.buttons.len());
                config.buttons.insert(to, button);
                self.save(&config);
            }
        }
        self.state()
    }

    /// Lo que ve el teléfono: sin las acciones (ni rutas, ni textos). `glyph`: el dibujo del icono
    /// (o null si es de texto)
    fn phone(&self) -> Value {
        let config = self.config.lock().unwrap();
        let buttons: Vec<Value> = config
            .buttons
            .iter()
            .map(|b| json!({ "id": b.id, "label": b.label, "icon": b.icon, "glyph": glyph(&b.icon), "color": b.color, "image": b.image.is_some() }))
            .collect();
        json!({
            "enabled": config.enabled,
            "columns": config.columns,
            "background": config.background,
            "keys": config.keys,
            "rev": self.rev().to_string(),
            "buttons": buttons,
        })
    }

    fn rev(&self) -> u64 {
        self.rev.load(Ordering::SeqCst)
    }

    fn icon(&self, id: &str) -> Option<Vec<u8>> {
        let config = self.config.lock().unwrap();
        config.buttons.iter().find(|b| b.id == id)?.image.as_deref().and_then(decode_png)
    }

    /// Pulsado en el teléfono: hace lo que diga el botón. Ok(nombre del botón) o Err((código HTTP, motivo))
    pub fn press(&self, id: &str) -> Result<String, (u16, String)> {
        if !self.enabled() {
            return Err((403, DISABLED.into()));
        }
        self.run(id)
    }

    /// "Probar" en Configuración: como si se pulsara, aunque los botones estén desactivados
    pub fn try_button(&self, id: &str) -> Result<String, String> {
        self.run(id).map_err(|(_, error)| error)
    }

    fn run(&self, id: &str) -> Result<String, (u16, String)> {
        let button = self.config.lock().unwrap().buttons.iter().find(|b| b.id == id).cloned();
        let button = button.ok_or((404, "Ese botón ya no existe: actualiza la página".to_string()))?;
        let _one_at_a_time = self.running.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let result = match &button.action {
            Action::Keys { keys } => keys::parse(keys).and_then(|combo| self.pc.keys(&combo)),
            Action::Media { command } => self.pc.media(*command),
            Action::App { kind, target, .. } => self.pc.app(kind, target),
            Action::Open { target } => self.pc.open(target),
            Action::Text { text, enter } => self.pc.text(text, *enter),
            Action::Dock { function } => self.pc.dock(*function),
        };
        result.map(|()| button.title().to_string()).map_err(|err| (500, err))
    }
}

/// Una pulsación esperando o en marcha (MAX_PRESSES a la vez)
struct Pending(Arc<Deck>);

impl Drop for Pending {
    fn drop(&mut self) {
        self.0.presses.fetch_sub(1, Ordering::SeqCst);
    }
}

/// /deck y /deck/... (remote.rs ya comprobó que es de la red local y que trae el token)
pub fn route(deck: &Arc<Deck>, req: Request, path: &str) {
    if !deck.enabled() {
        return respond_error(req, 403, json!({ "error": DISABLED, "disabled": true }));
    }
    let get = *req.method() == Method::Get;

    if get && path == "/deck" {
        if query_param(req.url(), "rev") == Some(deck.rev().to_string().as_str()) {
            return respond_empty(req, 304);
        }
        return respond_json(req, 200, deck.phone());
    }

    if get && let Some(id) = path.strip_prefix("/deck/icon/") {
        return match deck.icon(id) {
            Some(png) => {
                let res = Response::from_data(png)
                    .with_header(h("Content-Type", "image/png"))
                    .with_header(h("X-Content-Type-Options", "nosniff"))
                    // La URL lleva ?rev: si cambia el icono, cambia la URL
                    .with_header(h("Cache-Control", "private, max-age=86400"));
                let _ = req.respond(res);
            }
            None => respond_empty(req, 404),
        };
    }

    if *req.method() == Method::Post && let Some(id) = path.strip_prefix("/deck/press/") {
        if deck.presses.fetch_add(1, Ordering::SeqCst) >= MAX_PRESSES {
            deck.presses.fetch_sub(1, Ordering::SeqCst);
            return respond_error(req, 429, json!({ "error": "Demasiados botones a la vez: espera un momento" }));
        }
        let pending = Pending(Arc::clone(deck));
        let id = id.to_string();
        // Las teclas se mantienen un momento y abrir una app espera al helper: en otro hilo
        std::thread::spawn(move || {
            let result = pending.0.press(&id);
            drop(pending);
            match result {
                Ok(title) if wants_text(&req) => respond_text(req, 200, &format!("✓ {title}")),
                Ok(title) => respond_json(req, 200, json!({ "ok": true, "message": title })),
                Err((status, error)) => respond_error(req, status, json!({ "error": error })),
            }
        });
        return;
    }

    respond_empty(req, 404)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Apunta lo que haría cada botón; con `fail`, falla con ese motivo
    #[derive(Default)]
    pub(crate) struct FakePc {
        pub calls: Mutex<Vec<String>>,
        pub fail: Mutex<Option<String>>,
    }

    impl FakePc {
        fn record(&self, call: String) -> Result<(), String> {
            if let Some(reason) = self.fail.lock().unwrap().clone() {
                return Err(reason);
            }
            self.calls.lock().unwrap().push(call);
            Ok(())
        }
    }

    impl Pc for Arc<FakePc> {
        fn keys(&self, combo: &keys::Combo) -> Result<(), String> {
            self.record(format!("keys {}", combo.text()))
        }
        fn text(&self, text: &str, enter: bool) -> Result<(), String> {
            self.record(format!("text {text:?} enter={enter}"))
        }
        fn media(&self, command: MediaCommand) -> Result<(), String> {
            self.record(format!("media {}", command.helper()))
        }
        fn app(&self, kind: &str, target: &str) -> Result<(), String> {
            self.record(format!("app {kind} {target}"))
        }
        fn open(&self, target: &str) -> Result<(), String> {
            self.record(format!("open {target}"))
        }
        fn dock(&self, function: DockFunction) -> Result<(), String> {
            self.record(format!("dock {function:?}"))
        }
    }

    /// Carpeta nueva para cada llamada: las pruebas corren a la vez
    pub(crate) fn temp_dir(name: &str) -> PathBuf {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("my-dock-deck-{name}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// PNG de 1x1 en data URL
    pub(crate) const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

    fn button(raw: Value) -> Result<Button, String> {
        sanitize_button(&raw)
    }

    #[test]
    fn validation() {
        let b = button(json!({ "label": "  Escena 1 ", "icon": "clapperboard", "color": "#FF0080", "action": { "type": "keys", "keys": "ctrl+shift+f13" } })).unwrap();
        assert_eq!((b.label.as_str(), b.icon.as_str(), b.color.as_str()), ("Escena 1", "clapperboard", "#ff0080"));
        assert_eq!(b.action, Action::Keys { keys: "Ctrl+Shift+F13".into() });
        assert!(uuid::Uuid::parse_str(&b.id).is_ok()); // sin id, uno nuevo
        // Con id válido se conserva; uno raro se cambia
        assert_eq!(button(json!({ "id": "abc-1", "label": "x", "action": { "type": "media", "command": "mute" } })).unwrap().id, "abc-1");
        assert_ne!(button(json!({ "id": "../x", "label": "x", "action": { "type": "media", "command": "mute" } })).unwrap().id, "../x");

        let err = |raw: Value| button(raw).unwrap_err();
        assert_eq!(err(json!({ "action": { "type": "media", "command": "mute" } })), "Ponle un nombre o un icono");
        assert_eq!(err(json!({ "label": "x" })), "Elige qué hace el botón");
        assert_eq!(err(json!({ "label": "x", "action": { "type": "media", "command": "louder" } })), "Elige qué hace el botón");
        assert_eq!(err(json!({ "label": "x", "action": { "type": "shell", "command": "del" } })), "Elige qué hace el botón");
        assert!(err(json!({ "label": "x", "action": { "type": "keys", "keys": "Ctrl+Hola" } })).contains("no es una combinación válida"));
        assert_eq!(err(json!({ "label": "x", "icon": "no-existe-este", "action": { "type": "dock", "function": "dnd" } })), "Ese icono no existe: elige otro");
        assert_eq!(err(json!({ "label": "x", "image": "data:image/png;base64,AAAA", "action": { "type": "dock", "function": "lock" } })), "La imagen del icono no es válida");
        assert_eq!(err(json!({ "label": "x", "action": { "type": "text", "text": "  \n " } })), "Escribe el texto que se va a escribir");
        assert!(err(json!({ "label": "x", "action": { "type": "text", "text": "x".repeat(2001) } })).contains("2000"));
        assert_eq!(err(json!({ "label": "x", "action": { "type": "app", "kind": "file", "target": "C:\\no\\existe.exe" } })), "No se encontró esa app: elígela otra vez");
        assert_eq!(err(json!({ "label": "x", "action": { "type": "app", "kind": "otra", "target": "x" } })), "No se encontró esa app: elígela otra vez");

        // Color raro: sin color. Etiqueta larga: recortada
        let b = button(json!({ "label": "x".repeat(40), "color": "red", "image": DOT, "action": { "type": "text", "text": "hola\r\nqué tal", "enter": true } })).unwrap();
        assert_eq!((b.label.chars().count(), b.color.as_str(), b.image.as_deref()), (24, "", Some(DOT)));
        assert_eq!(b.action, Action::Text { text: "hola\nqué tal".into(), enter: true });

        // Los emojis de antes pasan a su icono (con o sin el selector de variante); unas letras, igual
        let icon = |icon: &str| button(json!({ "icon": icon, "action": { "type": "dock", "function": "dnd" } })).unwrap().icon;
        assert_eq!((icon("🎙️"), icon("🎙"), icon("⭐"), icon("OBS")), ("mic".into(), "mic".into(), "star".into(), "OBS".into()));
        assert_eq!(icon("picture-in-picture-2"), "picture-in-picture-2"); // más de 12 letras, pero existe

        let app = button(json!({ "label": "Calc", "action": { "type": "app", "kind": "app", "target": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "name": "Calculadora" } })).unwrap();
        assert_eq!(app.action, Action::App { kind: "app".into(), target: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into(), name: "Calculadora".into() });
    }

    #[test]
    fn glyphs() {
        // Todos los iconos de las categorías tienen dibujo, y todos los emojis de antes, su icono
        let set: Value = serde_json::from_str(include_str!("deck-icons.json")).unwrap();
        let listed: Vec<&str> = set["categories"].as_array().unwrap().iter().flat_map(|c| c["icons"].as_array().unwrap()).map(|n| n.as_str().unwrap()).collect();
        assert!(listed.len() > 150 && listed.len() == GLYPHS.len(), "{} / {}", listed.len(), GLYPHS.len());
        for name in listed {
            let node = glyph(name).and_then(Value::as_array).unwrap_or_else(|| panic!("{name}"));
            assert!(!node.is_empty() && node.iter().all(|n| n[0].is_string() && n[1].is_object()), "{name}");
        }
        for (emoji, name) in LEGACY_EMOJIS {
            assert!(glyph(name).is_some(), "{emoji} -> {name}");
        }
    }

    #[test]
    fn open_targets() {
        assert_eq!(open_target("https://twitch.tv/x?a=1").unwrap(), "https://twitch.tv/x?a=1");
        assert_eq!(open_target(" youtube.com/watch?v=1 ").unwrap(), "https://youtube.com/watch?v=1");
        assert_eq!(open_target("C:\\Users\\yo\\Videos").unwrap(), "C:\\Users\\yo\\Videos");
        assert_eq!(open_target("\\\\nas\\clips").unwrap(), "\\\\nas\\clips");
        for bad in ["", "javascript:alert(1)", "file:///C:/Windows", "ftp://x.com", "Videos\\clip.mp4", "hola", "dos palabras.com", "C:\\a\nb"] {
            assert!(open_target(bad).is_err(), "{bad}");
        }
        assert_eq!(open_target("file:///C:/x").unwrap_err(), "Solo se abren webs con http:// o https://");
    }

    #[test]
    fn buttons_and_presses() {
        let dir = temp_dir("press");
        let pc = Arc::new(FakePc::default());
        let deck = Deck::new(&dir, Arc::clone(&pc));
        assert_eq!(deck.state()["enabled"], false);
        assert_eq!(deck.state()["columns"], 4);

        let save = |raw: Value| deck.save_button(&raw).unwrap();
        let keys = save(json!({ "label": "Escena", "action": { "type": "keys", "keys": "F13" } }));
        let text = save(json!({ "icon": "OK", "action": { "type": "text", "text": "¡Hola chat!", "enter": true } }));
        let media = save(json!({ "label": "Pausa", "image": DOT, "action": { "type": "media", "command": "play-pause" } }));
        let dock = save(json!({ "label": "Luz", "icon": "lightbulb", "action": { "type": "dock", "function": "light" } }));
        let wave = save(json!({ "icon": "hand", "action": { "type": "text", "text": "o/" } }));
        let web = save(json!({ "label": "Canal", "action": { "type": "open", "target": "twitch.tv" } }));

        // Desactivado: no se pulsa nada desde el teléfono, pero se puede probar desde Configuración
        assert_eq!(deck.press(&keys), Err((403, DISABLED.into())));
        assert_eq!(deck.try_button(&media), Ok("Pausa".into()));
        pc.calls.lock().unwrap().clear();
        deck.update(&json!({ "enabled": true, "columns": 9 }));
        assert_eq!(deck.state()["columns"], 6);

        assert_eq!(deck.press(&keys), Ok("Escena".into()));
        assert_eq!(deck.press(&text), Ok("OK".into()));
        assert_eq!(deck.press(&wave), Ok("Hecho".into())); // un icono no es un nombre
        assert_eq!(deck.press(&media), Ok("Pausa".into()));
        assert_eq!(deck.press(&dock), Ok("Luz".into()));
        assert_eq!(deck.press(&web), Ok("Canal".into()));
        assert_eq!(
            *pc.calls.lock().unwrap(),
            ["keys F13", "text \"¡Hola chat!\" enter=true", "text \"o/\" enter=false", "media toggle", "dock Light", "open https://twitch.tv/"]
        );
        assert_eq!(deck.press("no-existe").unwrap_err().0, 404);
        *pc.fail.lock().unwrap() = Some("La luz no está conectada".into());
        assert_eq!(deck.press(&dock), Err((500, "La luz no está conectada".into())));

        // Cambiar uno (mismo id), moverlo y quitar otro
        deck.save_button(&json!({ "id": keys, "label": "Escena 2", "action": { "type": "keys", "keys": "F14" } })).unwrap();
        deck.move_button(&web, 0);
        deck.remove_button(&dock);
        deck.remove_button(&wave);
        let ids: Vec<String> = deck.state()["buttons"].as_array().unwrap().iter().map(|b| b["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(ids, [web.clone(), keys.clone(), text.clone(), media.clone()]);

        // El teléfono no ve las acciones; la imagen, por su ruta
        let phone = deck.phone();
        assert_eq!(phone["buttons"][1], json!({ "id": keys, "label": "Escena 2", "icon": "", "glyph": null, "color": "", "image": false }));
        assert_eq!(phone["buttons"][2]["glyph"], Value::Null); // "OK": de texto
        assert_eq!(phone["buttons"][3]["image"], true);
        assert_eq!((phone["background"].as_str(), phone["keys"].as_str()), (Some("classic"), Some("solid")));
        assert!(!phone.to_string().contains("F14") && !phone.to_string().contains("Hola chat"));
        assert!(deck.icon(&media).unwrap().starts_with(b"\x89PNG"));
        assert!(deck.icon(&keys).is_none());

        // Con icono, el teléfono recibe su dibujo
        deck.save_button(&json!({ "id": media, "label": "Pausa", "icon": "pause", "action": { "type": "media", "command": "play-pause" } })).unwrap();
        assert_eq!(&deck.phone()["buttons"][3]["glyph"], glyph("pause").unwrap());

        // El tema; un valor que no existe no cambia nada
        deck.update(&json!({ "background": "aurora", "keys": "glass" }));
        deck.update(&json!({ "background": "lava", "keys": 3 }));
        assert_eq!((deck.state()["background"].as_str(), deck.state()["keys"].as_str()), (Some("aurora"), Some("glass")));

        // Se guarda y se vuelve a leer igual; rev cambia con cada cambio
        let rev = deck.rev();
        deck.update(&json!({ "columns": 3 }));
        assert!(deck.rev() > rev);
        let again = Deck::new(&dir, Arc::new(FakePc::default()));
        assert_eq!(again.state(), deck.state());

        // Un botón que no se entiende se salta sin perder los demás; los emojis de antes pasan a
        // iconos al leerlos; un tema que no se entiende, el de siempre
        let mut raw: Value = serde_json::from_str(&std::fs::read_to_string(&deck.file).unwrap()).unwrap();
        raw["buttons"].as_array_mut().unwrap().push(json!({ "id": "futuro", "label": "?", "action": { "type": "obs", "scene": "x" } }));
        raw["buttons"][0]["icon"] = json!("💡");
        raw["background"] = json!("lava");
        std::fs::write(&deck.file, raw.to_string()).unwrap();
        let old = Deck::new(&dir, Arc::new(FakePc::default())).state();
        assert_eq!(old["buttons"].as_array().unwrap().len(), 4);
        assert_eq!(old["buttons"][0]["icon"], "lightbulb");
        assert_eq!((old["background"].as_str(), old["keys"].as_str()), (Some("classic"), Some("glass")));

        // Caben MAX_BUTTONS
        for i in 4..MAX_BUTTONS {
            deck.save_button(&json!({ "label": format!("{i}"), "action": { "type": "media", "command": "next" } })).unwrap();
        }
        assert!(deck.save_button(&json!({ "label": "uno más", "action": { "type": "media", "command": "next" } })).unwrap_err().contains("48"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
