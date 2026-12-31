//! Tu sesión de Mercado Libre y el mapa del repartidor en la tarjeta de «ya está cerca»
//! (src/alert/DeliveryMap.tsx).
//!
//! Mercado Libre no le da a nadie más dónde va tu repartidor, pero la página de tu compra lo muestra
//! en un mapa mientras viene. El dock abre esa página con tu sesión en una ventana suya,
//! transparente y encima del hueco del mapa de la tarjeta, y su script (ml-page.js) deja ver solo
//! el mapa.
//!
//! - La sesión vive en un perfil de WebView2 aparte (la carpeta «mercadolibre» de los datos locales
//!   del dock): sus cookies no se mezclan con las de las ventanas del dock y «Cerrar sesión» borra
//!   solo ese perfil. Se inicia una vez en una ventana normal con tus compras (Configuración ›
//!   Paquetes); cuando ya se ve tu cuenta, queda guardada y la ventana se cierra sola.
//! - La ventana del mapa es más grande que su hueco (es transparente y el ratón la atraviesa): así
//!   la página se arma como en una PC, con su mapa, y no como en un teléfono. Abre la lista de tus
//!   compras: los items que van en camino traen ahí el mapa del repartidor. El script busca el item
//!   de la compra (por su número, si el paquete ya tiene su página o los últimos 4 de su correo; por
//!   el producto; o el único con mapa) y deja ver solo su mapa; si el item no lo trae, entra en la
//!   página de la compra y lo busca ahí. Rust le pregunta al script cada poco qué pasa y se lo
//!   cuenta a la tarjeta (`dock:ml-map`).
//! - Tu lista de compras (`ml_purchases`): el dock la abre en una ventana que no se ve y el script
//!   devuelve de cada item su página (la del enlace de su foto), lo que dice y si trae el mapa. Con
//!   eso cada paquete guarda la página de su compra (src/lib/ml-purchases.ts): «Ver detalles» va
//!   directo a ella y el mapa, a su item.
//! - Esas páginas no tienen acceso a los comandos del dock (sus ventanas no están en las
//!   capacidades) y lo que dicen solo va al dock: la página de la compra donde salió el mapa se le
//!   pasa al paquete (`dock:ml-linked`) y se recuerda en memoria.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{alert, paths};

const DOCK: &str = "dock";
/// La ventana para entrar a tu cuenta: una normal, con marco (también tapa los widgets, desk.rs)
pub(crate) const LOGIN: &str = "ml-login";
const MAP_PREFIX: &str = "ml-map-";
/// La ventana (invisible) que lee tu lista de compras
const LIST_PREFIX: &str = "ml-list-";
/// Una ventana invisible para borrar la sesión cuando no hay otra de ese perfil abierta
const CLEANER: &str = "ml-clear";
/// La lista de tus compras: de ahí se entra a la de cada una (ordersUrl en src/lib/package-email.ts)
const PURCHASES: &str = "https://myaccount.mercadolibre.com.mx/my_purchases/list";
const SESSION_EVENT: &str = "dock:ml-session";
const MAP_EVENT: &str = "dock:ml-map";
/// El mapa encontró la página de la compra de un paquete: al dock, para guardarla con él
const LINK_EVENT: &str = "dock:ml-linked";
const SCRIPT: &str = include_str!("ml-page.js");
/// Lo que se le pregunta al script (url: la página de la compra del mapa que se ve)
const READ_STATE: &str = "window.__myDockMap ? { state: window.__myDockMap.state, info: window.__myDockMap.info, url: window.__myDockMap.url } : null";
/// Y al de la lista (con las compras, al terminar)
const READ_LIST: &str = "window.__myDockMap ? { state: window.__myDockMap.state, info: window.__myDockMap.info, list: window.__myDockMap.list } : null";
const POLL: Duration = Duration::from_millis(400);
/// Si en este tiempo no salió el mapa (ni el porqué), se da por perdido
const MAP_TIMEOUT: Duration = Duration::from_secs(45);
/// Lo que puede tardar en salir tu lista (el script se rinde a los 15 s de cargar)
const LIST_TIMEOUT: Duration = Duration::from_secs(40);
/// De tu lista: como mucho estas compras, y de cada una estos renglones (de este largo) y nombres
const MAX_LISTED: usize = 60;
const MAX_LINES: usize = 16;
const MAX_LINE: usize = 160;
const MAX_TITLES: usize = 6;
/// Con la sesión iniciada, la ventana se cierra sola después de esto (para que se vea que entró)
const LOGIN_CLOSE: Duration = Duration::from_millis(1500);
/// La página del mapa se arma de este tamaño (en píxeles lógicos), o del monitor si es más chico
const VIEWPORT: (f64, f64) = (1280.0, 900.0);
const MAX_ID: usize = 80;
const MAX_PRODUCT: usize = 200;
const MAX_INFO: usize = 240;
const MAX_URL: usize = 2048;

/// Lo que dice el script (timeout lo pone Rust; error, la tarjeta si no se pudo abrir)
const STATES: &[&str] = &["start", "searching", "opening", "loading", "map", "login", "signed-in", "nopurchase", "nomap", "away", "timeout", "error"];
/// Ya no hay mapa (la ventana se cierra)
const FAILED: &[&str] = &["login", "nopurchase", "nomap", "away", "timeout", "error"];
/// De paso: la tarjeta no los muestra
const QUIET: &[&str] = &["start", "opening", "signed-in"];

/// El hueco de la tarjeta, en píxeles CSS de su ventana (getBoundingClientRect)
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height].iter().all(|v| v.is_finite())
            && (40.0..=4000.0).contains(&self.width)
            && (40.0..=4000.0).contains(&self.height)
            && self.x.abs() <= 10_000.0
            && self.y.abs() <= 10_000.0
    }
}

/// Lo que pide la tarjeta para abrir el mapa
#[derive(Deserialize)]
pub struct MapOpen {
    /// El paquete ("test" en la prueba): de ahí sale la página de su compra si ya se encontró
    id: String,
    /// Para encontrar la compra en tu lista
    product: Option<String>,
    /// La página de su compra, si el paquete ya la tiene (de tu lista): se busca su item por el número
    #[serde(default)]
    url: Option<String>,
    /// Los últimos 4 del número de la compra (de su correo), si todavía no tiene su página
    #[serde(default)]
    order: Option<String>,
    rect: Rect,
    /// Las esquinas del hueco (arriba a la izquierda, arriba a la derecha, abajo a la derecha, abajo a la izquierda)
    radius: Option<[f64; 4]>,
}

struct MapWindow {
    label: String,
    /// La ventana de la tarjeta: a ella van sus avisos
    alert: String,
    id: String,
    number: u64,
    slot: Rect,
    radius: [f64; 4],
    /// Lo último que se le contó a la tarjeta
    last: Option<String>,
    /// Ya salió el mapa alguna vez (desde ahí no hay tiempo límite)
    shown: bool,
    /// No salió: la ventana se cierra
    done: bool,
    opened: Instant,
}

#[derive(Default)]
struct Inner {
    connected: bool,
    /// Paquete → la página de su compra donde salió el mapa (solo en memoria)
    found: HashMap<String, Url>,
    map: Option<MapWindow>,
    created: u64,
    /// La ventana de iniciar sesión ya vio tu cuenta (se está cerrando)
    signed_in: bool,
    /// Se está leyendo tu lista de compras (una a la vez)
    reading: bool,
}

pub struct MercadoLibre {
    path: PathBuf,
    profile: PathBuf,
    inner: Mutex<Inner>,
}

impl MercadoLibre {
    /// `path`: si hay sesión (mercadolibre.json); `profile`: la carpeta de su perfil de WebView2
    pub fn new(path: PathBuf, profile: PathBuf) -> Self {
        let connected = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|v| v.get("connected").and_then(Value::as_bool))
            .unwrap_or(false);
        let _ = std::fs::create_dir_all(&profile);
        Self { path, profile, inner: Mutex::new(Inner { connected, ..Inner::default() }) }
    }

    fn with<T>(&self, f: impl FnOnce(&mut Inner) -> T) -> T {
        f(&mut self.inner.lock().unwrap())
    }

    fn connected(&self) -> bool {
        self.with(|inner| inner.connected)
    }

    /// Lo guarda y avisa a las ventanas (Configuración, el planificador de las tarjetas)
    fn set_connected(&self, app: &AppHandle, connected: bool) {
        let changed = self.with(|inner| std::mem::replace(&mut inner.connected, connected) != connected);
        if !changed {
            return;
        }
        if let Err(err) = paths::write_atomic(&self.path, &json!({ "connected": connected }).to_string()) {
            eprintln!("[mercado libre] no se pudo guardar la sesión: {err}");
        }
        let _ = app.emit(SESSION_EVENT, json!({ "connected": connected }));
    }
}

pub fn is_ours(label: &str) -> bool {
    label == LOGIN || label == CLEANER || label.starts_with(MAP_PREFIX) || label.starts_with(LIST_PREFIX)
}

fn purchases() -> Url {
    Url::parse(PURCHASES).expect("la dirección de tus compras")
}

fn store_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    ["mercadolibre.com.mx", "mercadolibre.com"].iter().any(|base| host == *base || host.ends_with(&format!(".{base}")))
}

/// La ventana del mapa solo va por las páginas de Mercado Libre (también la de entrar, para que el
/// script diga que falta la sesión); nada de abrir otras apps (meli://, intent://)
fn store_page(url: &Url) -> bool {
    url.scheme() == "about" || (url.scheme() == "https" && url.host_str().is_some_and(store_host))
}

/// La de iniciar sesión puede pasar por otra página (la de Google, si entras con Google), pero
/// tampoco abre otras apps
fn web_page(url: &Url) -> bool {
    matches!(url.scheme(), "https" | "http" | "about" | "blob" | "data")
}

/// La página de una compra en tu cuenta (https://myaccount.mercadolibre.com.mx/…purchases…). Sin el
/// https:// también vale (copiada a mano)
fn purchase_url(text: &str) -> Option<Url> {
    let text = text.trim();
    if text.len() > MAX_URL {
        return None;
    }
    let full = if text.starts_with("myaccount.") { format!("https://{text}") } else { text.to_string() };
    let mut url = Url::parse(&full).ok()?;
    url.set_fragment(None);
    is_purchase(&url).then_some(url)
}

fn is_purchase(url: &Url) -> bool {
    let account = url.host_str().is_some_and(|host| host.eq_ignore_ascii_case("myaccount.mercadolibre.com.mx"));
    url.scheme() == "https" && account && url.path().to_ascii_lowercase().contains("purchases")
}

/// El número de la compra de su página (…/my-purchases/2000000000000001/status); la lista no tiene
fn purchase_id(url: &Url) -> Option<String> {
    let mut segments = url.path_segments()?;
    while let Some(segment) = segments.next() {
        if matches!(segment.to_ascii_lowercase().as_str(), "my-purchases" | "my_purchases" | "purchases") {
            let id = segments.next()?;
            let digits = (6..=24).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit());
            return digits.then(|| id.to_string());
        }
    }
    None
}

/// Sin controles ni espacios de más, y como mucho `max` letras
fn tidy(text: &str, max: usize) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(max).collect()
}

/// Los últimos 4 del número de una compra: solo 4 cifras
fn order_digits(text: Option<&str>) -> Option<String> {
    text.map(str::trim).filter(|t| t.len() == 4 && t.bytes().all(|b| b.is_ascii_digit())).map(String::from)
}

/// Un item de tu lista, como lo manda el script: su número, su página, lo que dice y si trae el mapa
fn listed(item: &Value) -> Option<Value> {
    let url = purchase_url(item.get("url")?.as_str()?)?;
    let id = purchase_id(&url)?;
    let texts = |key: &str, count: usize, len: usize| -> Vec<String> {
        item.get(key)
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(Value::as_str).map(|text| tidy(text, len)).filter(|text| !text.is_empty()).take(count).collect())
            .unwrap_or_default()
    };
    let map = item.get("map").and_then(Value::as_bool).unwrap_or(false);
    Some(json!({ "id": id, "url": url.as_str(), "lines": texts("lines", MAX_LINES, MAX_LINE), "titles": texts("titles", MAX_TITLES, MAX_PRODUCT), "map": map }))
}

/// Las compras de lo que leyó el script (cada una una vez, y no más de MAX_LISTED)
fn purchases_of(read: &Value) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    read.get("list")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(listed).filter(|p| seen.insert(p["id"].as_str().unwrap_or_default().to_string())).take(MAX_LISTED).collect())
        .unwrap_or_default()
}

/// El script con su configuración: ml-page.js es `(function (CONFIG) { … })` y esto lo llama
fn script(config: &Value) -> String {
    format!("{SCRIPT}({config});")
}

/// Lo que dijo el script (o Rust)
#[derive(Debug, PartialEq)]
struct Signal {
    state: String,
    info: Option<String>,
    /// La página de la compra del mapa que se ve (con su número)
    url: Option<Url>,
}

impl Signal {
    fn new(state: &str) -> Self {
        Self { state: state.into(), info: None, url: None }
    }

    /// Del resultado de READ_STATE (JSON). Solo estados conocidos; info, corta y sin controles; url,
    /// solo la página de una compra
    fn parse(json: &str) -> Option<Self> {
        let value: Value = serde_json::from_str(json).ok()?;
        let state = value.get("state")?.as_str()?;
        if !STATES.contains(&state) {
            return None;
        }
        let info = value
            .get("info")
            .and_then(Value::as_str)
            .map(|text| text.chars().filter(|c| !c.is_control()).take(MAX_INFO).collect::<String>())
            .filter(|text| !text.trim().is_empty());
        let url = value.get("url").and_then(Value::as_str).and_then(purchase_url).filter(|url| purchase_id(url).is_some());
        Some(Self { state: state.into(), info, url })
    }

    fn failed(&self) -> bool {
        FAILED.contains(&self.state.as_str())
    }

    fn key(&self) -> String {
        format!("{}|{}", self.state, self.info.as_deref().unwrap_or(""))
    }
}

// --- Dónde va la ventana del mapa ---------------------------------------------------------------------

/// La ventana del mapa (en píxeles físicos) y el hueco dentro de ella (en píxeles CSS)
#[derive(Debug, PartialEq)]
struct Placement {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    left: f64,
    top: f64,
}

/// Del tamaño de VIEWPORT (o del monitor, si es más chico), centrada en el hueco y sin salirse del
/// monitor: en otro monitor tendría otra escala y el mapa no caería en su sitio
fn placement(origin: PhysicalPosition<i32>, scale: f64, monitor: (PhysicalPosition<i32>, PhysicalSize<u32>), rect: Rect) -> Placement {
    let (at, area) = monitor;
    let (area_w, area_h) = (area.width as f64, area.height as f64);
    let width = (VIEWPORT.0 * scale).min(area_w).max(rect.width * scale).round();
    let height = (VIEWPORT.1 * scale).min(area_h).max(rect.height * scale).round();
    let slot_x = origin.x as f64 + rect.x * scale;
    let slot_y = origin.y as f64 + rect.y * scale;
    let fit = |want: f64, start: f64, span: f64, size: f64| want.min(start + span - size).max(start);
    let x = fit(slot_x + rect.width * scale / 2.0 - width / 2.0, at.x as f64, area_w, width).round();
    let y = fit(slot_y + rect.height * scale / 2.0 - height / 2.0, at.y as f64, area_h, height).round();
    Placement {
        position: PhysicalPosition::new(x as i32, y as i32),
        size: PhysicalSize::new(width as u32, height as u32),
        left: (slot_x - x) / scale,
        top: (slot_y - y) / scale,
    }
}

fn placement_for(alert: &WebviewWindow, rect: Rect) -> Option<Placement> {
    let scale = alert.scale_factor().ok()?;
    let origin = alert.inner_position().ok()?;
    let monitor = alert.current_monitor().ok().flatten()?;
    Some(placement(origin, scale, (*monitor.position(), *monitor.size()), rect))
}

/// El hueco para el script (CONFIG.slot y __myDockPlace)
fn slot_of(place: &Placement, rect: Rect, radius: [f64; 4]) -> Value {
    json!({ "left": place.left, "top": place.top, "width": rect.width, "height": rect.height, "radius": radius })
}

fn radius_of(radius: Option<[f64; 4]>) -> [f64; 4] {
    radius.unwrap_or([0.0; 4]).map(|r| if r.is_finite() { r.clamp(0.0, 80.0) } else { 0.0 })
}

fn put(map: &WebviewWindow, place: &Placement) {
    // Antes y después del tamaño, como la tarjeta (alert.rs): al cambiar de monitor Windows cambia el tamaño
    let _ = map.set_position(place.position);
    let _ = map.set_size(place.size);
    let _ = map.set_position(place.position);
}

// --- La sesión ------------------------------------------------------------------------------------------

#[tauri::command]
pub fn ml_session(ml: State<'_, MercadoLibre>) -> Value {
    json!({ "connected": ml.connected() })
}

/// Abre la ventana para iniciar sesión (o la trae al frente): la lista de tus compras, que manda a
/// la de entrar si no tienes la sesión
#[tauri::command]
pub async fn ml_login(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LOGIN) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let ml = app.state::<MercadoLibre>();
    ml.with(|inner| inner.signed_in = false);
    let window = WebviewWindowBuilder::new(&app, LOGIN, WebviewUrl::External(purchases()))
        .title("Mercado Libre · My Dock")
        .inner_size(480.0, 800.0)
        .min_inner_size(380.0, 520.0)
        .center()
        .data_directory(ml.profile.clone())
        .initialization_script(script(&json!({ "mode": "login" })))
        .on_navigation(web_page)
        .build()
        .map_err(|err| format!("No se pudo abrir Mercado Libre: {err}"))?;
    let _ = window.set_focus();
    watch(app.clone(), LOGIN.to_string());
    Ok(())
}

/// Borra tu sesión: todo el perfil de Mercado Libre del dock (cookies, almacenamiento)
#[tauri::command]
pub async fn ml_logout(app: AppHandle) -> Result<Value, String> {
    let ml = app.state::<MercadoLibre>();
    close_map(&app);
    // Hace falta una ventana de ese perfil: la de iniciar sesión, o una invisible solo para esto
    let (window, temporary) = match app.get_webview_window(LOGIN) {
        Some(window) => (window, false),
        None => {
            let window = match app.get_webview_window(CLEANER) {
                Some(window) => window,
                None => WebviewWindowBuilder::new(&app, CLEANER, WebviewUrl::External(Url::parse("about:blank").unwrap()))
                    .title("My Dock")
                    .data_directory(ml.profile.clone())
                    .visible(false)
                    .skip_taskbar(true)
                    .focusable(false)
                    .focused(false)
                    .build()
                    .map_err(|err| format!("No se pudo cerrar la sesión: {err}"))?,
            };
            (window, true)
        }
    };
    let cleared = window.clear_all_browsing_data().map_err(|err| format!("No se pudo cerrar la sesión: {err}"));
    if temporary {
        // Que termine de borrar antes de cerrarla
        tokio::time::sleep(Duration::from_secs(1)).await;
        let _ = window.destroy();
    } else {
        let _ = window.navigate(purchases());
    }
    cleared?;
    ml.with(|inner| inner.found.clear());
    ml.set_connected(&app, false);
    Ok(json!({ "connected": false }))
}

/// La página de la compra de un paquete (en la prueba, "test"); sin dirección, la olvida
#[tauri::command]
pub fn ml_remember(ml: State<'_, MercadoLibre>, id: String, url: Option<String>) -> Result<(), String> {
    if id.is_empty() || id.len() > MAX_ID {
        return Err("Paquete no válido".into());
    }
    match url.filter(|u| !u.trim().is_empty()) {
        None => {
            ml.with(|inner| inner.found.remove(&id));
            Ok(())
        }
        Some(text) => {
            let url = purchase_url(&text).ok_or("Ese enlace no es de una compra: copia el de la página de la compra (empieza con https://myaccount.mercadolibre.com.mx/)")?;
            ml.with(|inner| inner.found.insert(id, url));
            Ok(())
        }
    }
}

// --- Tu lista de compras ----------------------------------------------------------------------------------

/// Desde el dock: tus compras de la lista de Mercado Libre (de cada una, su número, su página y lo que
/// dice su tarjeta), leídas con tu sesión en una ventana que no se ve. Aquí no se guarda nada
#[tauri::command]
pub async fn ml_purchases(app: AppHandle, window: WebviewWindow) -> Result<Value, String> {
    if window.label() != DOCK {
        return Err("Solo desde el dock".into());
    }
    let ml = app.state::<MercadoLibre>();
    if !ml.connected() {
        return Err("Sin tu sesión de Mercado Libre: inicia sesión en Configuración › Paquetes".into());
    }
    let number = ml.with(|inner| {
        if inner.reading {
            return None;
        }
        inner.reading = true;
        inner.created += 1;
        Some(inner.created)
    });
    let Some(number) = number else { return Err("Ya se están leyendo tus compras: espera unos segundos".into()) };
    let label = format!("{LIST_PREFIX}{number}");
    let result = read_list(&app, &label).await;
    if let Some(list) = app.get_webview_window(&label) {
        let _ = list.destroy();
    }
    ml.with(|inner| inner.reading = false);
    result
}

async fn read_list(app: &AppHandle, label: &str) -> Result<Value, String> {
    let ml = app.state::<MercadoLibre>();
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::External(purchases()))
        .title("My Dock: tus compras")
        .data_directory(ml.profile.clone())
        .initialization_script(script(&json!({ "mode": "list" })))
        // Del tamaño de una PC, para que la lista se arme como en una (aunque no se vea)
        .inner_size(VIEWPORT.0, VIEWPORT.1)
        .visible(false)
        .decorations(false)
        .skip_taskbar(true)
        .focusable(false)
        .focused(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(store_page)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()
        .map_err(|err| format!("No se pudo abrir Mercado Libre: {err}"))?;
    // La respuesta llega en el hilo de la ventana: de ahí, por el canal
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let started = Instant::now();
    loop {
        tokio::time::sleep(POLL).await;
        if started.elapsed() > LIST_TIMEOUT {
            return Err("Mercado Libre tardó demasiado en mostrar tus compras".into());
        }
        let tx = tx.clone();
        let _ = window.eval_with_callback(READ_LIST, move |result| {
            let _ = tx.send(result);
        });
        let Ok(Some(result)) = tokio::time::timeout(Duration::from_secs(3), rx.recv()).await else { continue };
        let Ok(read) = serde_json::from_str::<Value>(&result) else { continue };
        match read.get("state").and_then(Value::as_str) {
            Some("list") => {
                let info = read.get("info").and_then(Value::as_str).map(|text| tidy(text, MAX_INFO));
                return Ok(json!({ "purchases": purchases_of(&read), "info": info }));
            }
            Some("login") => {
                ml.set_connected(app, false);
                return Err("Tu sesión de Mercado Libre se cerró: inicia sesión otra vez en Configuración › Paquetes".into());
            }
            Some("away") => return Err("Mercado Libre abrió otra página en lugar de tus compras".into()),
            _ => {}
        }
    }
}

// --- El mapa --------------------------------------------------------------------------------------------

/// Desde la tarjeta: abre el mapa encima de su hueco. Devuelve el número de este mapa (sus avisos lo
/// llevan: así la tarjeta no toma los de otro)
#[tauri::command]
pub async fn ml_map_open(app: AppHandle, window: WebviewWindow, input: MapOpen) -> Result<u64, String> {
    if !alert::is_alert(window.label()) {
        return Err("Solo desde la tarjeta".into());
    }
    if input.id.is_empty() || input.id.len() > MAX_ID || !input.rect.valid() {
        return Err("Mapa no válido".into());
    }
    let product = input.product.map(|p| p.chars().filter(|c| !c.is_control()).take(MAX_PRODUCT).collect::<String>()).filter(|p| !p.trim().is_empty());
    let order = order_digits(input.order.as_deref());
    let radius = radius_of(input.radius);
    // La de su compra, si ya la tiene (y es de una compra, no la lista)
    let linked = input.url.as_deref().and_then(purchase_url).filter(|url| purchase_id(url).is_some());
    close_map(&app);
    let place = placement_for(&window, input.rect).ok_or("No se sabe dónde está la tarjeta")?;

    let ml = app.state::<MercadoLibre>();
    let (label, number, linked) = ml.with(|inner| {
        inner.created += 1;
        let label = format!("{MAP_PREFIX}{}", inner.created);
        let linked = linked.or_else(|| inner.found.get(&input.id).cloned());
        inner.map = Some(MapWindow {
            label: label.clone(),
            alert: window.label().to_string(),
            id: input.id.clone(),
            number: inner.created,
            slot: input.rect,
            radius,
            last: None,
            shown: false,
            done: false,
            opened: Instant::now(),
        });
        (label, inner.created, linked)
    });
    // Siempre por tu lista: ahí cada compra que va en camino trae su mapa (con su número, el script
    // encuentra su item; si no está, entra en su página)
    let config = json!({
        "mode": "map",
        "id": linked.as_ref().and_then(purchase_id),
        "url": linked.as_ref().map(Url::as_str),
        "order": order,
        "product": product,
        "slot": slot_of(&place, input.rect, radius),
    });
    let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(purchases()))
        .title("My Dock: mapa del repartidor")
        .data_directory(ml.profile.clone())
        .initialization_script(script(&config))
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Como la tarjeta: no le quita el foco a nadie
        .focusable(false)
        .focused(false)
        // Se muestra ya en su sitio (sin activarse: tao usa SW_SHOWNOACTIVATE)
        .visible(false)
        .zoom_hotkeys_enabled(false)
        .on_navigation(store_page)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        // Siempre encima de la tarjeta, y Windows la cierra con ella
        .owner(&window)
        .and_then(|builder| builder.build());
    let map = match built {
        Ok(map) => map,
        Err(err) => {
            ml.with(|inner| {
                if inner.map.as_ref().is_some_and(|m| m.label == label) {
                    inner.map = None;
                }
            });
            return Err(format!("No se pudo abrir el mapa: {err}"));
        }
    };
    // La tarjeta se fue mientras se creaba
    if !ml.with(|inner| inner.map.as_ref().is_some_and(|m| m.label == label)) {
        let _ = map.destroy();
        return Err("La tarjeta ya se fue".into());
    }
    // El ratón la atraviesa: lo de abajo sigue siendo de la tarjeta (su botón de cerrar) o del juego
    let _ = map.set_ignore_cursor_events(true);
    put(&map, &place);
    let _ = map.show();
    watch(app.clone(), label);
    Ok(number)
}

/// Desde la tarjeta: el hueco se movió (la tarjeta terminó de entrar)
#[tauri::command]
pub fn ml_map_move(app: AppHandle, window: WebviewWindow, rect: Rect) -> Result<(), String> {
    if !alert::is_alert(window.label()) || !rect.valid() {
        return Err("Mapa no válido".into());
    }
    let ml = app.state::<MercadoLibre>();
    let moved = ml.with(|inner| {
        let map = inner.map.as_mut().filter(|m| m.alert == window.label() && m.slot != rect)?;
        map.slot = rect;
        Some((map.label.clone(), map.radius))
    });
    let Some((label, radius)) = moved else { return Ok(()) };
    let (Some(map), Some(place)) = (app.get_webview_window(&label), placement_for(&window, rect)) else { return Ok(()) };
    put(&map, &place);
    let _ = map.eval(format!("window.__myDockPlace && window.__myDockPlace({})", slot_of(&place, rect, radius)));
    Ok(())
}

/// Desde la tarjeta: se va (o se recoge); el mapa no puede seguir su animación
#[tauri::command]
pub fn ml_map_close(app: AppHandle, window: WebviewWindow) {
    if alert::is_alert(window.label()) {
        close_map_of(&app, window.label());
    }
}

fn close_map(app: &AppHandle) {
    let map = app.state::<MercadoLibre>().with(|inner| inner.map.take());
    if let Some(window) = map.and_then(|m| app.get_webview_window(&m.label)) {
        let _ = window.destroy();
    }
}

/// El mapa de esa tarjeta, si es el de ahora (alert.rs, al cerrarse su ventana)
pub fn close_map_of(app: &AppHandle, alert: &str) {
    let ml = app.state::<MercadoLibre>();
    let map = ml.with(|inner| if inner.map.as_ref().is_some_and(|m| m.alert == alert) { inner.map.take() } else { None });
    if let Some(window) = map.and_then(|m| app.get_webview_window(&m.label)) {
        let _ = window.destroy();
    }
}

/// Una de sus ventanas se cerró (lib.rs)
pub fn forget(app: &AppHandle, label: &str) {
    let Some(ml) = app.try_state::<MercadoLibre>() else { return };
    ml.with(|inner| {
        if label == LOGIN {
            inner.signed_in = false;
        }
        if inner.map.as_ref().is_some_and(|m| m.label == label) {
            inner.map = None;
        }
    });
}

/// Cada poco, qué dice el script de esa ventana (hasta que se cierra, o el mapa no sale)
fn watch(app: AppHandle, label: String) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(POLL).await;
            let Some(window) = app.get_webview_window(&label) else { break };
            if label.starts_with(MAP_PREFIX) {
                let ml = app.state::<MercadoLibre>();
                let now = ml.with(|inner| inner.map.as_ref().filter(|m| m.label == label).map(|m| (m.done, m.shown, m.opened.elapsed())));
                let Some((done, shown, elapsed)) = now else { break };
                if done {
                    break;
                }
                if !shown && elapsed > MAP_TIMEOUT {
                    map_state(&app, &label, Signal::new("timeout"));
                    break;
                }
            }
            let (handle, name) = (app.clone(), label.clone());
            // La respuesta llega en el hilo de la ventana: lo demás, fuera de él
            let _ = window.eval_with_callback(READ_STATE, move |result| {
                let (app, label) = (handle.clone(), name.clone());
                tauri::async_runtime::spawn(async move {
                    if let Some(signal) = Signal::parse(&result) {
                        if label == LOGIN {
                            login_state(&app, &signal);
                        } else {
                            map_state(&app, &label, signal);
                        }
                    }
                });
            });
        }
    });
}

fn login_state(app: &AppHandle, signal: &Signal) {
    if signal.state != "signed-in" {
        return;
    }
    let ml = app.state::<MercadoLibre>();
    ml.set_connected(app, true);
    if ml.with(|inner| std::mem::replace(&mut inner.signed_in, true)) {
        return; // ya se está cerrando
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(LOGIN_CLOSE).await;
        if let Some(window) = app.get_webview_window(LOGIN) {
            let _ = window.destroy();
        }
    });
}

fn map_state(app: &AppHandle, label: &str, signal: Signal) {
    let ml = app.state::<MercadoLibre>();
    let update = ml.with(|inner| {
        let map = inner.map.as_mut().filter(|m| m.label == label)?;
        let key = signal.key();
        if map.done || map.last.as_deref() == Some(key.as_str()) {
            return None;
        }
        map.last = Some(key);
        map.done = signal.failed();
        map.shown |= signal.state == "map";
        Some((map.alert.clone(), map.number, map.id.clone()))
    });
    let Some((alert, number, id)) = update else { return };
    let window = app.get_webview_window(label);
    if signal.state == "map" {
        // Para la siguiente tarjeta de este paquete: su compra (y el paquete la guarda). La dice el
        // script (la del item de la lista); si no, la página donde salió
        let url = signal.url.clone().or_else(|| window.as_ref().and_then(|w| w.url().ok()).filter(|url| is_purchase(url) && purchase_id(url).is_some()));
        if let Some(url) = url {
            if id != "test" {
                let _ = app.emit_to(DOCK, LINK_EVENT, json!({ "id": id, "url": url.as_str() }));
            }
            ml.with(|inner| inner.found.insert(id, url));
        }
    }
    if signal.state == "login" {
        ml.set_connected(app, false);
    }
    if !QUIET.contains(&signal.state.as_str()) {
        let _ = app.emit_to(alert.as_str(), MAP_EVENT, json!({ "label": alert, "map": number, "state": signal.state, "info": signal.info }));
    }
    if signal.failed() {
        if let Some(window) = window {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect { x, y, width, height }
    }

    #[test]
    fn purchase_links() {
        // Como el de «Ver compra» (números de ejemplo)
        let url = purchase_url("https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000001/status?packId=2000000000000002&orderId=2000000000000003#arriba").unwrap();
        assert_eq!(url.as_str(), "https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000001/status?packId=2000000000000002&orderId=2000000000000003");
        assert!(purchase_url("  myaccount.mercadolibre.com.mx/my_purchases/2000000000000001/detail ").is_some());
        assert!(purchase_url("https://MyAccount.MercadoLibre.com.mx/my_purchases/list").is_some());
        // Otra página, otro sitio, sin https o algo que no es una dirección
        assert!(purchase_url("https://myaccount.mercadolibre.com.mx/profile").is_none());
        assert!(purchase_url("https://www.mercadolibre.com.mx/my-purchases/2000000000000001").is_none());
        assert!(purchase_url("http://myaccount.mercadolibre.com.mx/my_purchases/list").is_none());
        assert!(purchase_url("https://myaccount.mercadolibre.com.mx.ejemplo.com/my_purchases/list").is_none());
        assert!(purchase_url("javascript:alert(1)").is_none());
        assert!(purchase_url("").is_none());
        assert!(purchase_url(&format!("https://myaccount.mercadolibre.com.mx/my_purchases/{}", "1".repeat(MAX_URL))).is_none());
    }

    #[test]
    fn purchase_numbers() {
        let id = |text: &str| purchase_id(&Url::parse(text).unwrap());
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000001/status?packId=2000000000000002").as_deref(), Some("2000000000000001"));
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/My_Purchases/2000000000000001/detail").as_deref(), Some("2000000000000001"));
        // La lista, un número corto o con letras
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/my_purchases/list"), None);
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/my_purchases/12345/detail"), None);
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/my_purchases/20000000000x/detail"), None);
        assert_eq!(id("https://myaccount.mercadolibre.com.mx/my-purchases"), None);
    }

    #[test]
    fn listed_purchases() {
        let status = "https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000002/status?packId=2000000000000012&orderId=2000000000000002";
        let read = json!({ "state": "list", "list": [
            { "url": status, "lines": ["Llega hoy", "  Lámpara De Escritorio\u{7}  Led  ", "", "x".repeat(400)], "titles": ["Lámpara De Escritorio Led"], "map": true },
            // La misma compra otra vez, otro sitio, sin https, la lista (sin número), sin enlace, otra cosa
            { "url": "https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000002/detail", "lines": ["Otra vez"] },
            { "url": "https://www.ejemplo.com/my-purchases/2000000000000003/status", "lines": ["En camino"] },
            { "url": "http://myaccount.mercadolibre.com.mx/my-purchases/2000000000000004/status" },
            { "url": "https://myaccount.mercadolibre.com.mx/my_purchases/list", "lines": ["Compras"] },
            { "lines": ["Entregado"] },
            "no es una compra",
            { "url": "https://myaccount.mercadolibre.com.mx/my_purchases/2000000000000005/detail", "lines": "no es una lista", "titles": [1, "Mochila urbana"] },
        ]});
        let purchases = purchases_of(&read);
        assert_eq!(purchases.len(), 2);
        assert_eq!(purchases[0]["id"], "2000000000000002");
        assert_eq!(purchases[0]["url"], status);
        let lines = purchases[0]["lines"].as_array().unwrap();
        assert_eq!(lines[..2], [json!("Llega hoy"), json!("Lámpara De Escritorio Led")]);
        assert_eq!(lines[2].as_str().unwrap().chars().count(), MAX_LINE);
        assert_eq!(purchases[0]["titles"], json!(["Lámpara De Escritorio Led"]));
        // Si trae el mapa del repartidor (sin decirlo, no)
        assert_eq!(purchases[0]["map"], json!(true));
        assert_eq!(purchases[1]["map"], json!(false));
        assert_eq!(purchases[1]["id"], "2000000000000005");
        assert_eq!(purchases[1]["lines"], json!([]));
        assert_eq!(purchases[1]["titles"], json!(["Mochila urbana"]));

        // Como mucho MAX_LISTED, cada una con MAX_LINES renglones
        let many: Vec<Value> = (0..80)
            .map(|n| json!({ "url": format!("https://myaccount.mercadolibre.com.mx/my_purchases/{}/detail", 2000000000000100u64 + n), "lines": vec!["Entregado"; 30] }))
            .collect();
        let purchases = purchases_of(&json!({ "list": many }));
        assert_eq!(purchases.len(), MAX_LISTED);
        assert_eq!(purchases[0]["lines"].as_array().unwrap().len(), MAX_LINES);
        assert!(purchases_of(&json!({ "state": "list", "list": null })).is_empty());
    }

    #[test]
    fn where_windows_go() {
        let ok = |s: &str| store_page(&Url::parse(s).unwrap());
        assert!(ok("https://myaccount.mercadolibre.com.mx/my_purchases/list"));
        assert!(ok("https://www.mercadolibre.com/jms/mlm/lgz/login"));
        assert!(ok("about:blank"));
        assert!(!ok("http://myaccount.mercadolibre.com.mx/my_purchases/list"));
        assert!(!ok("https://mercadolibre.com.mx.ejemplo.com/"));
        assert!(!ok("https://www.ejemplo.com/"));
        assert!(!ok("meli://home"));
        let web = |s: &str| web_page(&Url::parse(s).unwrap());
        assert!(web("https://accounts.ejemplo.com/signin"));
        assert!(!web("intent://scan/#Intent;scheme=meli;end"));
        assert!(!web("mailto:ana@ejemplo.com"));
        assert!(!web("meli://purchases"));
        // Las ventanas de Mercado Libre (lib.rs las olvida al cerrarse); el dock y las tarjetas no
        assert!(is_ours("ml-login") && is_ours("ml-map-2") && is_ours("ml-list-3") && is_ours("ml-clear"));
        assert!(!is_ours("dock") && !is_ours("alert-1"));
    }

    #[test]
    fn purchase_digits() {
        assert_eq!(order_digits(Some("8148")).as_deref(), Some("8148"));
        assert_eq!(order_digits(Some(" 0042 ")).as_deref(), Some("0042"));
        for bad in ["", "123", "12345", "12a4", "١٢٣٤"] {
            assert_eq!(order_digits(Some(bad)), None, "{bad}");
        }
        assert_eq!(order_digits(None), None);
    }

    #[test]
    fn signals() {
        assert_eq!(Signal::parse(r#"{"state":"map","info":"Google Maps"}"#), Some(Signal { state: "map".into(), info: Some("Google Maps".into()), url: None }));
        // La compra del mapa: solo la página de una compra (con su número)
        let status = "https://myaccount.mercadolibre.com.mx/post-purchase/my-purchases/2000000000000004/status?packId=2000000000000004&orderId=2000000000000004";
        let with_url = Signal::parse(&json!({ "state": "map", "info": "Google Maps", "url": status }).to_string()).unwrap();
        assert_eq!(with_url.url.map(String::from).as_deref(), Some(status));
        for bad in ["https://myaccount.mercadolibre.com.mx/my_purchases/list", "https://www.ejemplo.com/my-purchases/2000000000000004/status", "javascript:alert(1)"] {
            assert_eq!(Signal::parse(&json!({ "state": "map", "url": bad }).to_string()).unwrap().url, None, "{bad}");
        }
        assert_eq!(Signal::parse(r#"{"state":"searching","info":null}"#), Some(Signal::new("searching")));
        assert_eq!(Signal::parse(r#"{"state":"searching","info":"  "}"#), Some(Signal::new("searching")));
        assert_eq!(Signal::parse("null"), None);
        assert_eq!(Signal::parse(r#"{"state":"hack"}"#), None);
        assert_eq!(Signal::parse(r#"{"state":5}"#), None);
        assert_eq!(Signal::parse("no es json"), None);
        // info: sin saltos de línea y corta
        let long = Signal::parse(&json!({ "state": "nomap", "info": format!("a\nb{}", "c".repeat(500)) }).to_string()).unwrap();
        assert_eq!(long.info.as_deref().map(|i| i.chars().count()), Some(MAX_INFO));
        assert!(long.info.unwrap().starts_with("abc"));
        assert!(Signal::new("nomap").failed());
        assert!(Signal::new("login").failed());
        assert!(!Signal::new("map").failed());
        assert!(!Signal::new("loading").failed());
    }

    #[test]
    fn the_script() {
        let product = "Funda \"Para\" Celular\u{2028}</script>";
        let text = script(&json!({ "mode": "map", "product": product }));
        assert!(text.starts_with(SCRIPT));
        assert!(text.ends_with(");"));
        // El producto va como texto de JSON: las comillas, escapadas
        assert!(text.contains(r#"Funda \"Para\" Celular"#));
        // ml-page.js es una función sin llamar (la llama esto)
        assert!(SCRIPT.trim_end().ends_with("})"));
        assert!(SCRIPT.contains("(function (CONFIG)"));
    }

    #[test]
    fn map_placement() {
        let monitor = (PhysicalPosition::new(0, 0), PhysicalSize::new(1080, 1920));
        // Escala 1: la tarjeta (520 de ancho) en el centro de un monitor vertical; el hueco arriba de ella
        let place = placement(PhysicalPosition::new(280, 550), 1.0, monitor, rect(70.0, 90.0, 380.0, 236.0));
        // Del ancho del monitor (más chico que 1280) y 900 de alto, centrada en el hueco
        assert_eq!(place.size, PhysicalSize::new(1080, 900));
        assert_eq!(place.position.x, 0);
        assert_eq!(place.position.y, 640 + 118 - 450);
        assert_eq!((place.left, place.top), (350.0, 450.0 - 118.0));
        // Escala 1.25, junto a la orilla derecha de un monitor ancho que empieza en x = 1080
        let wide = (PhysicalPosition::new(1080, 0), PhysicalSize::new(2560, 1440));
        let place = placement(PhysicalPosition::new(3000, 100), 1.25, wide, rect(40.0, 20.0, 380.0, 236.0));
        assert_eq!(place.size, PhysicalSize::new(1600, 1125));
        assert_eq!(place.position, PhysicalPosition::new(1080 + 2560 - 1600, 0));
        let slot_x = 3000.0 + 40.0 * 1.25;
        assert_eq!(place.left, (slot_x - 2040.0) / 1.25);
        assert_eq!(place.top, (100.0 + 20.0 * 1.25) / 1.25);
        // El hueco siempre cabe dentro de la ventana
        assert!(place.left >= 0.0 && place.left + 380.0 <= 1600.0 / 1.25);
        // Un monitor más chico que el hueco: la ventana, del hueco
        let tiny = (PhysicalPosition::new(0, 0), PhysicalSize::new(300, 200));
        let place = placement(PhysicalPosition::new(0, 0), 1.0, tiny, rect(0.0, 0.0, 380.0, 236.0));
        assert_eq!(place.size, PhysicalSize::new(380, 236));
        assert_eq!(place.position, PhysicalPosition::new(0, 0));
    }

    #[test]
    fn rects_and_corners() {
        assert!(rect(70.0, 0.0, 380.0, 236.0).valid());
        assert!(!rect(70.0, 0.0, 10.0, 236.0).valid());
        assert!(!rect(f64::NAN, 0.0, 380.0, 236.0).valid());
        assert!(!rect(0.0, 0.0, 380.0, 9000.0).valid());
        assert_eq!(radius_of(Some([30.0, 30.0, 0.0, -4.0])), [30.0, 30.0, 0.0, 0.0]);
        assert_eq!(radius_of(Some([f64::INFINITY, 500.0, 0.0, 0.0])), [0.0, 80.0, 0.0, 0.0]);
        assert_eq!(radius_of(None), [0.0; 4]);
    }

    #[test]
    fn session_file() {
        let dir = std::env::temp_dir().join(format!("my-dock-ml-{}", uuid::Uuid::new_v4()));
        let path = dir.join("mercadolibre.json");
        let profile = dir.join("perfil");
        assert!(!MercadoLibre::new(path.clone(), profile.clone()).connected());
        assert!(profile.is_dir());
        paths::write_atomic(&path, r#"{"connected":true}"#).unwrap();
        assert!(MercadoLibre::new(path.clone(), profile.clone()).connected());
        std::fs::write(&path, "roto").unwrap();
        assert!(!MercadoLibre::new(path, profile).connected());
        let _ = std::fs::remove_dir_all(dir);
    }
}
