//! Compartir archivos entre el teléfono y la PC por la red local (los textos, los enlaces y el
//! portapapeles van en share_text.rs, con las mismas rutas /share/...).
//!
//! Va en el servidor de los avisos (remote.rs, puerto 47200) y con su mismo token:
//!
//!   GET  /share              -> { enabled, maxBytes, items, texts, blocked }: lo que la PC ofrece al
//!                               teléfono, qué partes de Texto están activas y qué extensiones rechaza
//!   POST /share/upload       -> el teléfono envía archivos: uno en el cuerpo (nombre en
//!                               X-File-Name, con encodeURIComponent) o varios como form-data
//!                               (HTTP Shortcuts, curl -F...). Con ?reply=text responde un texto
//!                               corto en vez de JSON (lo que muestra el aviso de HTTP Shortcuts)
//!   GET  /share/file/<id>    -> uno de los ofrecidos (?thumb=1 miniatura de una imagen, ?download=1 adjunto)
//!   GET  /share/http-shortcuts.zip -> los atajos para el menú Compartir de Android (http_shortcuts.rs)
//!
//! El token se pide siempre, también desde la propia PC: sin él, cualquier web abierta en la PC
//! podría escribir en la carpeta (un POST "simple" no pasa por CORS).
//!
//! Las imágenes se reconocen por sus primeros bytes (JPEG, PNG, GIF, WebP, BMP, HEIC o AVIF): la
//! extensión sale de ahí, no del nombre que manda el teléfono, y van a su carpeta (por defecto
//! Imágenes\My Dock). El resto conserva su extensión (limpia) y va a otra (por defecto
//! Descargas\My Dock), marcado como descargado de internet: Windows avisa antes de abrirlo. Los
//! programas y scripts (.exe, .bat, .ps1...) se rechazan salvo que se permitan en los ajustes.
//!
//! Al teléfono solo se le dan ids, nunca rutas: lo que ofrece la PC son archivos que eligió el
//! usuario o capturas del portapapeles. Nada de lo que se le envía se abre como una página con el
//! origen del servidor (CSP sandbox, y como adjunto salvo imágenes, audio, vídeo y texto).
//!
//! Configuración › Teléfono cambia los ajustes y las listas (se guardan en remote-share.json) y
//! ve las miniaturas por el protocolo dockshare.

use crate::http_shortcuts;
use crate::multipart::{self, Multipart};
use crate::notifications::now_ms;
use crate::paths;
use crate::remote::{h, header, query_param, respond_empty, respond_json};
use crate::share_text::{self, Desktop};
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tiny_http::{Method, Request, Response};

/// Protocolo con el que la UI ve las miniaturas: http://dockshare.localhost/<id>
pub const SCHEME: &str = "dockshare";

const MB: u64 = 1024 * 1024;
/// Lo más que se puede elegir como tamaño máximo por archivo (4 GB)
const MAX_MB: u64 = 4096;
const MAX_RECEIVED: usize = 24; // las que se recuerdan para Configuración
const MAX_OFFERED: usize = 60;
/// Transferencias a la vez (cada una ocupa un hilo)
const MAX_TRANSFERS: usize = 6;
const MAX_NAME: usize = 80;
/// Lo que llega seguido se avisa junto
const BATCH_QUIET: Duration = Duration::from_millis(1500);
const THUMB_SIZE: u32 = 320;
const MAX_THUMBS: usize = 64;
/// No se decodifican archivos más grandes (para miniaturas o el portapapeles)
const MAX_DECODE: u64 = 40 * MB;
/// Formatos que el navegador ya sabe mostrar: sin miniatura propia, se envía el original
const MAX_RAW_PREVIEW: u64 = 8 * MB;

// --- Tipos de imagen --------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Kind {
    ext: &'static str,
    mime: &'static str,
    /// Otras extensiones válidas para el mismo formato (se respeta la que traía el nombre)
    alts: &'static [&'static str],
}

const JPEG: Kind = Kind { ext: "jpg", mime: "image/jpeg", alts: &["jpeg", "jfif"] };
const PNG: Kind = Kind { ext: "png", mime: "image/png", alts: &[] };
const GIF: Kind = Kind { ext: "gif", mime: "image/gif", alts: &[] };
const WEBP: Kind = Kind { ext: "webp", mime: "image/webp", alts: &[] };
const BMP: Kind = Kind { ext: "bmp", mime: "image/bmp", alts: &[] };
const HEIC: Kind = Kind { ext: "heic", mime: "image/heic", alts: &["heif"] };
const AVIF: Kind = Kind { ext: "avif", mime: "image/avif", alts: &[] };

/// Bytes suficientes para reconocer cualquiera de los formatos
const HEAD: usize = 64;
/// Archivos por petición (form-data)
const MAX_FILES: usize = 100;
const MAX_EXT: usize = 16;
/// Programas y scripts: Windows los ejecuta con un doble clic (o montan discos que se saltan los
/// avisos). Se rechazan salvo que se permitan en los ajustes, y abrirlos desde el dock solo los
/// muestra en su carpeta
const PROGRAMS: &[&str] = &[
    "exe", "com", "scr", "pif", "cpl", "msi", "msp", "mst", "msu", "msix", "msixbundle", "appx", "appxbundle", "appinstaller",
    "application", "appref-ms", "bat", "cmd", "ps1", "ps1xml", "ps2", "ps2xml", "psc1", "psc2", "psd1", "psm1", "vb", "vbe",
    "vbs", "js", "jse", "ws", "wsf", "wsc", "wsh", "hta", "jar", "lnk", "url", "scf", "reg", "inf", "msc", "gadget", "sct",
    "shb", "shs", "xll", "wsb", "diagcab", "chm", "hlp", "settingcontent-ms", "library-ms", "search-ms", "vhd", "vhdx",
];

/// Formato de imagen por la firma de los primeros bytes (no por la extensión ni por lo que diga
/// el cliente). None: no es una imagen
fn sniff(head: &[u8]) -> Option<Kind> {
    if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(JPEG);
    }
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some(PNG);
    }
    if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        return Some(GIF);
    }
    if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        return Some(WEBP);
    }
    // BM + tamaño + 4 bytes reservados a cero: "BM" solo es demasiado poco
    if head.len() >= 14 && head.starts_with(b"BM") && head[6..10] == [0, 0, 0, 0] {
        return Some(BMP);
    }
    // ISO BMFF: [tamaño][ftyp][marca principal][versión][marcas compatibles...]
    if head.len() >= 12 && &head[4..8] == b"ftyp" {
        let size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let (compatible, _) = head[16..size.clamp(16, head.len())].as_chunks::<4>();
        let brands: Vec<&[u8]> = std::iter::once(&head[8..12]).chain(compatible.iter().map(|b| b.as_slice())).collect();
        if brands.iter().any(|b| matches!(*b, b"avif" | b"avis")) {
            return Some(AVIF);
        }
        if brands.iter().any(|b| matches!(*b, b"heic" | b"heix" | b"hevc" | b"hevx" | b"heim" | b"heis" | b"mif1" | b"msf1")) {
            return Some(HEIC);
        }
    }
    None
}

/// Lee hasta llenar `buf` o llegar al final
fn read_head(reader: &mut impl Read, buf: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match reader.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => {}
            Err(err) => return Err(err),
        }
    }
    Ok(filled)
}

fn sniff_file(path: &Path) -> Option<Kind> {
    let mut head = [0u8; HEAD];
    let n = read_head(&mut File::open(path).ok()?, &mut head).ok()?;
    sniff(&head[..n])
}

// --- Nombres de archivo -----------------------------------------------------------------------------

/// Nombres que Windows reserva para dispositivos (CON, NUL, COM1...), con o sin extensión
fn is_reserved(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4 && base.as_bytes()[3].is_ascii_digit())
}

/// Parte del nombre sin extensión, válida en Windows
fn clean_stem(stem: &str) -> String {
    let cleaned: String = stem
        .chars()
        .map(|c| if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') { '_' } else { c })
        .take(MAX_NAME)
        .collect();
    // Sin puntos ni espacios al principio o al final (Windows los quita o los oculta)
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if is_reserved(trimmed) { format!("_{trimmed}") } else { trimmed.to_owned() }
}

/// Una extensión razonable (letras, números, - y _): si no, el nombre se queda sin extensión
fn valid_ext(ext: &str) -> bool {
    (1..=MAX_EXT).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Nombre con el que se guarda: el del teléfono (limpio); una imagen, con la extensión de su
/// formato real, y el resto, con la suya
fn file_name(raw: &str, kind: Option<Kind>) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let (stem, ext) = match base.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && (kind.is_some() || valid_ext(ext)) => (stem, ext.to_ascii_lowercase()),
        _ => (base, String::new()),
    };
    let ext = match kind {
        Some(kind) if ext == kind.ext || kind.alts.contains(&ext.as_str()) => ext,
        Some(kind) => kind.ext.to_owned(),
        None => ext,
    };
    let stem = clean_stem(stem);
    let stem = match (stem.is_empty(), kind) {
        (false, _) => stem,
        (true, Some(_)) => "Imagen del teléfono".to_owned(),
        (true, None) => "Archivo del teléfono".to_owned(),
    };
    if ext.is_empty() { stem } else { format!("{stem}.{ext}") }
}

/// ¿Lo ejecutaría Windows con un doble clic? (por la extensión, que es lo que mira Windows)
pub fn is_program(path: &Path) -> bool {
    let name = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let name = name.trim_end_matches(['.', ' ']);
    name.rsplit_once('.').is_some_and(|(_, ext)| PROGRAMS.contains(&ext))
}

/// Marca de "descargado de internet" (Zone.Identifier, como los navegadores): Windows avisa antes
/// de abrirlo y Office lo abre en vista protegida. En discos sin NTFS no se puede: no pasa nada
fn mark_downloaded(path: &Path) {
    let mut stream = path.as_os_str().to_owned();
    stream.push(":Zone.Identifier");
    let _ = fs::write(PathBuf::from(stream), "[ZoneTransfer]\r\nZoneId=3\r\n");
}

/// Mueve `tmp` a `folder\name` o, si ya existe, a "name (1)", "name (2)"... Reserva el nombre con
/// create_new para que dos subidas con el mismo nombre no se pisen
fn place(tmp: &Path, folder: &Path, name: &str) -> io::Result<PathBuf> {
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    for n in 0..1000 {
        let candidate = match n {
            0 => folder.join(name),
            _ if ext.is_empty() => folder.join(format!("{stem} ({n})")),
            _ => folder.join(format!("{stem} ({n}).{ext}")),
        };
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(reserved) => {
                drop(reserved);
                return match fs::rename(tmp, &candidate) {
                    Ok(()) => Ok(candidate),
                    Err(err) => {
                        let _ = fs::remove_file(&candidate);
                        Err(err)
                    }
                };
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(err),
        }
    }
    Err(io::Error::other("no queda ningún nombre libre"))
}

fn hex_value(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Deshace encodeURIComponent (lo que no sea un %XX válido se deja tal cual)
pub(crate) fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_value(bytes[i + 1]), hex_value(bytes[i + 2]))
        {
            out.push(hi << 4 | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Content-Disposition para descargar con el nombre original: en ASCII para los navegadores
/// viejos y en UTF-8 (RFC 5987) para el resto
fn content_disposition(name: &str) -> String {
    let ascii: String = name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' { c } else { '_' }).collect();
    let mut encoded = String::new();
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            encoded.push(b as char);
        } else {
            encoded.push_str(&format!("%{b:02X}"));
        }
    }
    format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

// --- Imágenes -----------------------------------------------------------------------------------

/// JPEG o PNG decodificado y girado según su EXIF (las fotos del teléfono suelen venir de lado)
fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    let mut decoder = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    Some(image)
}

fn decodable(path: &Path) -> Option<Vec<u8>> {
    let size = fs::metadata(path).ok()?.len();
    let kind = sniff_file(path)?;
    (size <= MAX_DECODE && (kind == JPEG || kind == PNG)).then(|| fs::read(path).ok()).flatten()
}

/// Miniatura en JPEG; para GIF, WebP, BMP y AVIF (que no se decodifican aquí) el original si no
/// es muy grande. None con HEIC: el navegador del dock no lo muestra
fn make_preview(path: &Path) -> Option<(Vec<u8>, &'static str)> {
    if let Some(bytes) = decodable(path) {
        let thumb = decode(&bytes)?.thumbnail(THUMB_SIZE, THUMB_SIZE).to_rgb8();
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82).encode_image(&thumb).ok()?;
        return Some((out, JPEG.mime));
    }
    let kind = sniff_file(path)?;
    let small = fs::metadata(path).ok()?.len() <= MAX_RAW_PREVIEW;
    (small && matches!(kind, GIF | WEBP | BMP | AVIF)).then(|| fs::read(path).ok().map(|bytes| (bytes, kind.mime))).flatten()
}

/// La imagen como mapa de bits (se pega en cualquier app); si no se puede decodificar, como
/// archivo (se pega en el Explorador o en un chat)
fn copy_to_clipboard(path: &Path) {
    let Ok(mut clipboard) = arboard::Clipboard::new() else { return };
    let result = match decodable(path).and_then(|bytes| decode(&bytes)) {
        Some(image) => {
            let rgba = image.to_rgba8();
            let (width, height) = (rgba.width() as usize, rgba.height() as usize);
            clipboard.set_image(arboard::ImageData { width, height, bytes: Cow::Owned(rgba.into_raw()) })
        }
        None => clipboard.set().file_list(&[path]),
    };
    if let Err(err) = result {
        eprintln!("[compartir] no se pudo copiar al portapapeles: {err}");
    }
}

/// Bytes de la miniatura y su tipo MIME
pub type Preview = Arc<(Vec<u8>, &'static str)>;

/// Últimas miniaturas generadas, por id
#[derive(Default)]
struct Previews(VecDeque<(String, Preview)>);

impl Previews {
    fn get(&self, id: &str) -> Option<Preview> {
        self.0.iter().find(|(key, _)| key == id).map(|(_, preview)| Arc::clone(preview))
    }

    fn put(&mut self, id: &str, preview: Preview) {
        self.0.retain(|(key, _)| key != id);
        self.0.push_back((id.to_owned(), preview));
        while self.0.len() > MAX_THUMBS {
            self.0.pop_front();
        }
    }
}

// --- Ajustes y listas -------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Interruptor general: imágenes, textos, enlaces y portapapeles
    pub enabled: bool,
    /// Dónde se guardan las imágenes recibidas. None = Imágenes\My Dock
    pub folder: Option<String>,
    /// Dónde se guarda el resto de archivos. None = Descargas\My Dock
    pub files_folder: Option<String>,
    /// Tamaño máximo de cada archivo recibido
    pub max_mb: u32,
    /// Aceptar programas y scripts (PROGRAMS)
    pub allow_programs: bool,
    /// Notificación al recibir
    pub notify: bool,
    /// Copiar al portapapeles lo último recibido
    pub copy: bool,
    /// Horas que lo ofrecido sigue disponible para el teléfono (0 = siempre)
    pub keep_hours: u32,
    /// El teléfono puede copiar textos en el portapapeles de la PC
    pub receive_text: bool,
    /// El teléfono puede abrir enlaces en el navegador de la PC
    pub open_links: bool,
    /// El teléfono puede leer lo copiado en la PC (nunca lo de gestores de contraseñas)
    pub read_clipboard: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            folder: None,
            files_folder: None,
            max_mb: 100,
            allow_programs: false,
            notify: true,
            copy: false,
            keep_hours: 24,
            receive_text: true,
            open_links: true,
            read_clipboard: false,
        }
    }
}

impl Settings {
    /// Aplica los campos válidos de `patch`. Las carpetas solo se pueden quitar (volver a las de
    /// por defecto): se eligen con el diálogo de Windows (Share::set_folder)
    fn merged(&self, patch: &Value) -> Self {
        let mut next = self.clone();
        if let Some(value) = patch.get("enabled").and_then(Value::as_bool) {
            next.enabled = value;
        }
        if patch.get("folder").is_some_and(Value::is_null) {
            next.folder = None;
        }
        if patch.get("filesFolder").is_some_and(Value::is_null) {
            next.files_folder = None;
        }
        if let Some(mb) = patch.get("maxMb").and_then(Value::as_u64) {
            next.max_mb = mb.clamp(1, MAX_MB) as u32;
        }
        if let Some(value) = patch.get("notify").and_then(Value::as_bool) {
            next.notify = value;
        }
        if let Some(value) = patch.get("copy").and_then(Value::as_bool) {
            next.copy = value;
        }
        if let Some(hours) = patch.get("keepHours").and_then(Value::as_u64) {
            next.keep_hours = hours.min(24 * 365) as u32;
        }
        for (key, field) in [
            ("allowPrograms", &mut next.allow_programs),
            ("receiveText", &mut next.receive_text),
            ("openLinks", &mut next.open_links),
            ("readClipboard", &mut next.read_clipboard),
        ] {
            if let Some(value) = patch.get(key).and_then(Value::as_bool) {
                *field = value;
            }
        }
        next
    }

    /// Lo guardado en disco (aquí sí se aceptan las carpetas, si son rutas absolutas)
    fn from_saved(saved: &Value) -> Self {
        let mut settings = Settings::default().merged(saved);
        let absolute = |key: &str| saved[key].as_str().filter(|f| Path::new(f).is_absolute()).map(str::to_owned);
        settings.folder = absolute("folder");
        settings.files_folder = absolute("filesFolder");
        settings
    }

    fn max_bytes(&self) -> u64 {
        u64::from(self.max_mb) * MB
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: String,
    path: PathBuf,
    /// Nombre que se muestra (y con el que se descarga)
    name: String,
    size: u64,
    at: u64,
    /// Copia del portapapeles en la carpeta del dock: se borra al quitarla de la lista
    #[serde(default)]
    temp: bool,
    /// Imagen (con miniatura y visor) u otro archivo. Lo guardado antes de los archivos eran imágenes
    #[serde(default = "yes")]
    image: bool,
}

fn yes() -> bool {
    true
}

impl Item {
    /// Para Configuración (con la URL de la miniatura)
    fn public(&self) -> Value {
        json!({
            "id": self.id, "name": self.name, "size": self.size, "at": self.at, "image": self.image,
            "url": format!("http://{SCHEME}.localhost/{}", self.id),
        })
    }

    /// Para el teléfono: sin rutas
    fn phone(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "size": self.size, "at": self.at, "image": self.image })
    }

    fn forget(&self) {
        if self.temp {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[derive(Default, Deserialize)]
struct Saved {
    #[serde(default)]
    settings: Value,
    #[serde(default)]
    offered: Vec<Item>,
    #[serde(default)]
    received: Vec<Item>,
}

struct Inner {
    settings: Settings,
    /// Lo que la PC ofrece al teléfono (lo más reciente primero)
    offered: Vec<Item>,
    /// Lo último recibido del teléfono (lo más reciente primero)
    received: Vec<Item>,
}

/// Lo recibido desde el último aviso
#[derive(Default)]
struct Batch {
    generation: u64,
    count: usize,
    images: usize,
    /// Carpetas donde quedó (las imágenes y el resto pueden ir a carpetas distintas)
    folders: Vec<PathBuf>,
    last: Option<Item>,
}

/// Carpetas por defecto de lo recibido
pub struct Folders {
    /// Imágenes\My Dock
    pub images: PathBuf,
    /// Descargas\My Dock
    pub files: PathBuf,
}

/// Una de las dos carpetas de lo recibido
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Images,
    Files,
}

impl Target {
    /// "files" o cualquier otra cosa (las imágenes)
    pub fn from_name(name: Option<&str>) -> Self {
        if name == Some("files") { Target::Files } else { Target::Images }
    }
}

type Hook = Box<dyn Fn(Value) + Send + Sync>;

pub struct Share {
    file: PathBuf,
    /// Capturas del portapapeles que se ofrecen al teléfono
    cache: PathBuf,
    defaults: Folders,
    inner: Mutex<Inner>,
    previews: Mutex<Previews>,
    transfers: AtomicUsize,
    batch: Mutex<Batch>,
    /// Estado nuevo para la UI
    on_change: Hook,
    /// Notificaciones del dock ("archivo recibido", "copiado desde el teléfono")
    on_notify: Hook,
    /// Portapapeles y navegador de la PC (share_text.rs)
    desktop: Box<dyn Desktop>,
}

/// Una subida o descarga en curso (MAX_TRANSFERS a la vez)
struct Transfer(Arc<Share>);

impl Drop for Transfer {
    fn drop(&mut self) {
        self.0.transfers.fetch_sub(1, Ordering::SeqCst);
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
}

impl Share {
    pub fn new(
        app_data: &Path,
        defaults: Folders,
        on_change: impl Fn(Value) + Send + Sync + 'static,
        on_notify: impl Fn(Value) + Send + Sync + 'static,
    ) -> Arc<Self> {
        Self::with_desktop(app_data, defaults, on_change, on_notify, Box::new(share_text::System))
    }

    /// Con otro escritorio (las pruebas, para no tocar el portapapeles ni abrir el navegador)
    pub(crate) fn with_desktop(
        app_data: &Path,
        defaults: Folders,
        on_change: impl Fn(Value) + Send + Sync + 'static,
        on_notify: impl Fn(Value) + Send + Sync + 'static,
        desktop: Box<dyn Desktop>,
    ) -> Arc<Self> {
        let file = paths::data_file(app_data, "remote-share.json");
        let cache = file.with_file_name("share-clipboard");
        let saved: Saved = fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        let inner = Inner { settings: Settings::from_saved(&saved.settings), offered: saved.offered, received: saved.received };

        // Capturas que quedaron huérfanas (p. ej. si se cerró el dock a medias)
        if let Ok(entries) = fs::read_dir(&cache) {
            for entry in entries.flatten() {
                if !inner.offered.iter().any(|item| same_path(&item.path, &entry.path())) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }

        let share = Arc::new(Share {
            file,
            cache,
            defaults,
            inner: Mutex::new(inner),
            previews: Mutex::new(Previews::default()),
            transfers: AtomicUsize::new(0),
            batch: Mutex::new(Batch::default()),
            on_change: Box::new(on_change),
            on_notify: Box::new(on_notify),
            desktop,
        });
        share.prune();
        share
    }

    fn save(&self, inner: &Inner) {
        let json = json!({ "settings": inner.settings, "offered": inner.offered, "received": inner.received });
        if let Err(err) = paths::write_atomic(&self.file, &serde_json::to_string_pretty(&json).unwrap()) {
            eprintln!("[compartir] no se pudo guardar remote-share.json: {err}");
        }
    }

    pub fn settings(&self) -> Settings {
        self.inner.lock().unwrap().settings.clone()
    }

    pub(crate) fn desktop(&self) -> &dyn Desktop {
        self.desktop.as_ref()
    }

    pub(crate) fn notify(&self, notification: Value) {
        (self.on_notify)(notification);
    }

    fn folder_of(&self, settings: &Settings, target: Target) -> PathBuf {
        let (chosen, default) = match target {
            Target::Images => (&settings.folder, &self.defaults.images),
            Target::Files => (&settings.files_folder, &self.defaults.files),
        };
        chosen.as_ref().map(PathBuf::from).unwrap_or_else(|| default.clone())
    }

    /// Carpeta de las imágenes o del resto de lo recibido
    pub fn folder(&self, target: Target) -> PathBuf {
        self.folder_of(&self.inner.lock().unwrap().settings, target)
    }

    /// Quita lo ofrecido que caducó y lo que ya no existe en disco. true si cambió algo
    fn prune(&self) -> bool {
        let mut inner = self.inner.lock().unwrap();
        let keep = u64::from(inner.settings.keep_hours) * 3_600_000;
        let now = now_ms();
        let before = (inner.offered.len(), inner.received.len());
        inner.offered.retain(|item| {
            let alive = (keep == 0 || now.saturating_sub(item.at) < keep) && item.path.is_file();
            if !alive {
                item.forget();
            }
            alive
        });
        inner.received.retain(|item| item.path.is_file());
        let changed = before != (inner.offered.len(), inner.received.len());
        if changed {
            self.save(&inner);
        }
        changed
    }

    /// { settings, folder, defaultFolder, filesFolder, defaultFilesFolder, offered, received } para
    /// Configuración
    pub fn state(&self) -> Value {
        self.prune();
        let inner = self.inner.lock().unwrap();
        json!({
            "settings": inner.settings,
            "folder": self.folder_of(&inner.settings, Target::Images),
            "defaultFolder": self.defaults.images,
            "filesFolder": self.folder_of(&inner.settings, Target::Files),
            "defaultFilesFolder": self.defaults.files,
            "offered": inner.offered.iter().map(Item::public).collect::<Vec<_>>(),
            "received": inner.received.iter().map(Item::public).collect::<Vec<_>>(),
        })
    }

    fn changed(&self) -> Value {
        let state = self.state();
        (self.on_change)(state.clone());
        state
    }

    pub fn update(&self, patch: &Value) -> Value {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.settings = inner.settings.merged(patch);
            self.save(&inner);
        }
        self.changed()
    }

    pub fn set_folder(&self, target: Target, folder: &Path) -> Value {
        if folder.is_absolute() {
            let mut inner = self.inner.lock().unwrap();
            let chosen = Some(folder.to_string_lossy().into_owned());
            match target {
                Target::Images => inner.settings.folder = chosen,
                Target::Files => inner.settings.files_folder = chosen,
            }
            self.save(&inner);
        }
        self.changed()
    }

    fn add_offered(inner: &mut Inner, item: Item) {
        inner.offered.retain(|old| {
            let same = same_path(&old.path, &item.path);
            if same {
                old.forget();
            }
            !same
        });
        inner.offered.insert(0, item);
        for old in inner.offered.drain(MAX_OFFERED.min(inner.offered.len())..) {
            old.forget();
        }
    }

    /// Ofrece archivos de la PC al teléfono. (añadidos, descartados: carpetas o que ya no existen)
    pub fn offer(&self, paths: &[PathBuf]) -> (usize, usize) {
        let mut added = 0;
        let mut inner = self.inner.lock().unwrap();
        for path in paths {
            let Some(size) = fs::metadata(path).ok().filter(|m| m.is_file()).map(|m| m.len()) else { continue };
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Archivo".into());
            let image = sniff_file(path).is_some();
            Self::add_offered(&mut inner, Item { id: new_id(), path: path.clone(), name, size, at: now_ms(), temp: false, image });
            added += 1;
        }
        if added > 0 {
            self.save(&inner);
        }
        drop(inner);
        if added > 0 {
            self.changed();
        }
        (added, paths.len() - added)
    }

    /// Ofrece lo que haya en el portapapeles: archivos copiados en el Explorador o una imagen (una
    /// captura), que se guarda como PNG con el nombre `label`
    pub fn offer_clipboard(&self, label: &str) -> Result<usize, String> {
        let mut clipboard = arboard::Clipboard::new().map_err(|_| "No se pudo abrir el portapapeles".to_owned())?;
        if let Ok(files) = clipboard.get().file_list()
            && !files.is_empty()
        {
            let (added, _) = self.offer(&files);
            return if added > 0 { Ok(added) } else { Err("Lo copiado son carpetas: copia los archivos de dentro".into()) };
        }
        let image = clipboard.get_image().map_err(|_| "No hay archivos ni imágenes en el portapapeles".to_owned())?;
        let rgba = RgbaImage::from_raw(image.width as u32, image.height as u32, image.bytes.into_owned())
            .ok_or_else(|| "La imagen del portapapeles no es válida".to_owned())?;
        fs::create_dir_all(&self.cache).map_err(|err| format!("No se pudo guardar la imagen: {err}"))?;
        let id = new_id();
        let path = self.cache.join(format!("{id}.png"));
        rgba.save_with_format(&path, image::ImageFormat::Png).map_err(|err| format!("No se pudo guardar la imagen: {err}"))?;
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let stem = clean_stem(label);
        let name = format!("{}.png", if stem.is_empty() { "Portapapeles" } else { &stem });
        {
            let mut inner = self.inner.lock().unwrap();
            Self::add_offered(&mut inner, Item { id, path, name, size, at: now_ms(), temp: true, image: true });
            self.save(&inner);
        }
        self.changed();
        Ok(1)
    }

    /// Deja de ofrecer un archivo (o todos con None). Los archivos del usuario no se tocan
    pub fn remove(&self, id: Option<&str>) -> Value {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.offered.retain(|item| {
                let gone = id.is_none_or(|id| item.id == id);
                if gone {
                    item.forget();
                }
                !gone
            });
            self.save(&inner);
        }
        self.changed()
    }

    /// Ruta de un archivo ofrecido o recibido (solo ids conocidos: nunca una ruta de fuera)
    pub fn path_of(&self, id: &str) -> Option<PathBuf> {
        let inner = self.inner.lock().unwrap();
        inner.offered.iter().chain(&inner.received).find(|item| item.id == id).map(|item| item.path.clone())
    }

    fn offered(&self, id: &str) -> Option<Item> {
        self.inner.lock().unwrap().offered.iter().find(|item| item.id == id).cloned()
    }

    /// Miniatura (o el original, si el navegador ya lo muestra) de una imagen ofrecida o recibida.
    /// None con lo que no es una imagen
    pub fn preview(&self, id: &str) -> Option<Preview> {
        if let Some(cached) = self.previews.lock().unwrap().get(id) {
            return Some(cached);
        }
        let preview = Arc::new(make_preview(&self.path_of(id)?)?);
        self.previews.lock().unwrap().put(id, Arc::clone(&preview));
        Some(preview)
    }

    // --- Lo que llega del teléfono --------------------------------------------------------------

    fn begin_transfer(self: &Arc<Self>) -> Option<Transfer> {
        if self.transfers.fetch_add(1, Ordering::SeqCst) >= MAX_TRANSFERS {
            self.transfers.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        Some(Transfer(Arc::clone(self)))
    }

    fn received(self: &Arc<Self>, item: Item) {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.received.insert(0, item.clone());
            inner.received.truncate(MAX_RECEIVED);
            self.save(&inner);
        }
        self.changed();

        let generation = {
            let mut batch = self.batch.lock().unwrap();
            batch.generation += 1;
            batch.count += 1;
            batch.images += usize::from(item.image);
            if let Some(folder) = item.path.parent()
                && !batch.folders.iter().any(|f| f == folder)
            {
                batch.folders.push(folder.to_owned());
            }
            batch.last = Some(item);
            batch.generation
        };
        let share = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(BATCH_QUIET);
            share.flush(generation);
        });
    }

    /// Avisa (y copia lo último) cuando deja de llegar algo
    fn flush(&self, generation: u64) {
        let batch = {
            let mut batch = self.batch.lock().unwrap();
            if batch.generation != generation {
                return;
            }
            std::mem::replace(&mut *batch, Batch { generation, ..Batch::default() })
        };
        let Some(last) = &batch.last else { return };
        let settings = self.settings();
        if settings.copy {
            copy_to_clipboard(&last.path);
        }
        if settings.notify {
            (self.on_notify)(received_notification(&batch, last, settings.copy));
        }
    }
}

fn size_label(bytes: u64) -> String {
    if bytes >= 1024 * MB {
        format!("{:.1} GB", bytes as f64 / (1024 * MB) as f64)
    } else if bytes >= MB {
        format!("{:.1} MB", bytes as f64 / MB as f64)
    } else {
        format!("{} KB", bytes.div_ceil(1024))
    }
}

/// "25 MB", "2 GB"
fn mb_label(mb: u32) -> String {
    if mb >= 1024 && mb.is_multiple_of(1024) { format!("{} GB", mb / 1024) } else { format!("{mb} MB") }
}

/// Aviso del dock (con el formato de notifications::normalize). Al hacer clic se abre lo recibido
/// (`share.id`) o, si llegaron varios, se muestra el último en su carpeta (`share.reveal`)
fn received_notification(batch: &Batch, last: &Item, copied: bool) -> Value {
    let (title, message) = if batch.count == 1 {
        let copied = match (copied, last.image) {
            (false, _) => "",
            (true, true) => " · copiada al portapapeles",
            (true, false) => " · copiado al portapapeles",
        };
        let title = if last.image { "Imagen recibida" } else { "Archivo recibido" };
        (title.to_owned(), format!("{} · {}{copied}", last.name, size_label(last.size)))
    } else {
        let title = if batch.images == batch.count {
            format!("{} imágenes recibidas", batch.count)
        } else {
            format!("{} archivos recibidos", batch.count)
        };
        let place = match batch.folders.as_slice() {
            [folder] => format!("En la carpeta {}", folder.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()),
            _ => "Las imágenes y el resto, cada uno en su carpeta".to_owned(),
        };
        let copied = if copied { " · lo último, en el portapapeles" } else { "" };
        (title, format!("{place}{copied}"))
    };
    json!({
        "id": new_id(),
        "variant": "success",
        "title": title,
        "source": "Teléfono",
        "message": message,
        "receivedAt": now_ms(),
        "origin": "network",
        "share": { "id": last.id, "reveal": batch.count > 1, "image": last.image },
    })
}

// --- HTTP ---------------------------------------------------------------------------------------

/// ¿Pide la respuesta en texto (?reply=text)? Es lo que enseña el aviso de HTTP Shortcuts
pub(crate) fn wants_text(req: &Request) -> bool {
    query_param(req.url(), "reply") == Some("text")
}

pub(crate) fn respond_text(req: Request, status: u16, text: &str) {
    let res = Response::from_string(text).with_status_code(status).with_header(h("Content-Type", "text/plain; charset=utf-8"));
    let _ = req.respond(res);
}

/// Error en JSON ({ error, ... }) o, con ?reply=text, en una línea
pub(crate) fn respond_error(req: Request, status: u16, body: Value) {
    if wants_text(&req) {
        let text = format!("✗ {}", body["error"].as_str().unwrap_or("Error"));
        respond_text(req, status, &text)
    } else {
        respond_json(req, status, body)
    }
}

/// Host de la petición (la dirección con la que el teléfono llega a la PC), si es razonable
fn request_host(req: &Request) -> Option<String> {
    let host = header(req, "Host")?;
    let valid = !host.is_empty() && host.len() <= 255 && host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-.:[]".contains(&b));
    valid.then(|| host.to_owned())
}

/// /share y /share/... (remote.rs ya comprobó que es de la red local y que trae `token`)
pub fn route(share: &Arc<Share>, req: Request, path: &str, token: &str) {
    if !share.settings().enabled {
        return respond_error(req, 403, json!({ "error": "Compartir con el teléfono está desactivado en la PC", "disabled": true }));
    }

    // El atajo para el menú Compartir de Android, con la dirección que usó el teléfono
    if *req.method() == Method::Get && path == "/share/http-shortcuts.zip" {
        let Some(host) = request_host(&req) else { return respond_empty(req, 400) };
        let res = Response::from_data(http_shortcuts::export_zip(&format!("http://{host}"), token))
            .with_header(h("Content-Type", "application/zip"))
            .with_header(h("Content-Disposition", "attachment; filename=\"my-dock.zip\""))
            .with_header(h("Cache-Control", "no-store"));
        let _ = req.respond(res);
        return;
    }

    if *req.method() == Method::Get && path == "/share" {
        share.prune();
        let inner = share.inner.lock().unwrap();
        let s = &inner.settings;
        let body = json!({
            "enabled": true,
            "maxBytes": s.max_bytes(),
            "items": inner.offered.iter().map(Item::phone).collect::<Vec<_>>(),
            "texts": { "copy": s.receive_text, "open": s.open_links, "clipboard": s.read_clipboard },
            // Para que la página avise sin enviar nada (la PC lo comprueba igualmente)
            "blocked": if s.allow_programs { &[][..] } else { PROGRAMS },
        });
        drop(inner);
        return respond_json(req, 200, body);
    }

    let job = if *req.method() == Method::Post && path == "/share/upload" {
        Job::Upload
    } else if let Some(id) = (*req.method() == Method::Get).then(|| path.strip_prefix("/share/file/")).flatten().filter(|id| valid_id(id)) {
        Job::File(id.to_owned())
    } else if let Some(route) = share_text::Route::of(req.method(), path) {
        Job::Text(route)
    } else {
        return respond_empty(req, 404);
    };

    // Cada transferencia en su hilo: un teléfono lento no bloquea a los demás
    let Some(transfer) = share.begin_transfer() else {
        return respond_error(req, 503, json!({ "error": "La PC está ocupada con otras transferencias" }));
    };
    let share = Arc::clone(share);
    std::thread::spawn(move || {
        match job {
            Job::Upload => upload_files(&share, req),
            Job::File(id) => serve_file(&share, req, &id),
            Job::Text(route) => share_text::handle(&share, req, route),
        }
        drop(transfer);
    });
}

/// Lo que se atiende en un hilo aparte
enum Job {
    Upload,
    File(String),
    Text(share_text::Route),
}

enum BodyError {
    TooBig,
    Empty,
    /// Un programa o script (PROGRAMS) y no se permiten
    Program,
    /// Más de MAX_FILES en una petición
    TooMany,
    /// El cuerpo se cortó o no se pudo leer
    Io(io::Error),
    /// No se pudo escribir en la carpeta
    Save(io::Error),
}

impl From<io::Error> for BodyError {
    fn from(err: io::Error) -> Self {
        BodyError::Io(err)
    }
}

impl BodyError {
    fn status(&self) -> u16 {
        match self {
            BodyError::TooBig | BodyError::TooMany => 413,
            BodyError::Program => 415,
            BodyError::Empty | BodyError::Io(_) => 400,
            BodyError::Save(_) => 500,
        }
    }

    /// Frase para la página del teléfono
    fn message(&self, max_mb: u32) -> String {
        match self {
            BodyError::TooBig => format!("El archivo pasa de {}", mb_label(max_mb)),
            BodyError::Empty => "El archivo está vacío".into(),
            BodyError::Program => "Por seguridad, la PC no acepta programas ni scripts (.exe, .msi, .bat, .ps1…)".into(),
            BodyError::TooMany => format!("Demasiados archivos a la vez (máximo {MAX_FILES})"),
            BodyError::Io(_) => "No se pudo recibir el archivo completo".into(),
            BodyError::Save(_) => "No se pudo guardar el archivo en la PC".into(),
        }
    }

    /// Lo mismo, corto (para el aviso de HTTP Shortcuts)
    fn short(&self, max_mb: u32) -> String {
        match self {
            BodyError::TooBig => format!("pasa de {}", mb_label(max_mb)),
            BodyError::Empty => "está vacío".into(),
            BodyError::Program => "es un programa (la PC no los acepta)".into(),
            BodyError::TooMany => "demasiados a la vez".into(),
            BodyError::Io(_) => "se cortó el envío".into(),
            BodyError::Save(_) => "no se pudo guardar en la PC".into(),
        }
    }
}

/// Cómo se guarda lo que llega (de los ajustes del momento)
struct Rules {
    max: u64,
    allow_programs: bool,
    images: PathBuf,
    files: PathBuf,
}

impl Rules {
    fn of(share: &Share, settings: &Settings) -> Self {
        Rules {
            max: settings.max_bytes(),
            allow_programs: settings.allow_programs,
            images: share.folder_of(settings, Target::Images),
            files: share.folder_of(settings, Target::Files),
        }
    }
}

/// Un archivo guardado
struct Stored {
    path: PathBuf,
    size: u64,
    image: bool,
}

/// Un archivo que llegó (o no) del teléfono
struct Upload {
    /// Nombre con el que llegó (sin carpetas), para los errores
    sent_as: String,
    result: Result<Stored, BodyError>,
}

/// Guarda un archivo con el nombre que mandó el teléfono (limpio y sin pisar nada): una imagen
/// (por su contenido) en su carpeta y el resto en la suya. `tmp`: el .part a medias, para borrarlo
/// si algo falla
fn store(rules: &Rules, raw_name: &str, reader: impl Read, tmp: &mut Option<PathBuf>) -> Result<Stored, BodyError> {
    let mut reader = reader.take(rules.max + 1);
    let mut head = [0u8; HEAD];
    let n = read_head(&mut reader, &mut head)?;
    if n == 0 {
        return Err(BodyError::Empty);
    }
    let kind = sniff(&head[..n]);
    let name = file_name(raw_name, kind);
    if !rules.allow_programs && is_program(Path::new(&name)) {
        return Err(BodyError::Program);
    }

    let folder = if kind.is_some() { &rules.images } else { &rules.files };
    fs::create_dir_all(folder).map_err(BodyError::Save)?;
    let part = folder.join(format!(".my-dock-{}.part", new_id()));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&part).map_err(BodyError::Save)?;
    *tmp = Some(part.clone());
    file.write_all(&head[..n]).map_err(BodyError::Save)?;
    let size = n as u64 + io::copy(&mut reader, &mut file)?;
    drop(file);
    if size > rules.max {
        return Err(BodyError::TooBig);
    }
    let path = place(&part, folder, &name).map_err(BodyError::Save)?;
    *tmp = None;
    if kind.is_none() {
        mark_downloaded(&path);
    }
    Ok(Stored { path, size, image: kind.is_some() })
}

fn save_upload(rules: &Rules, raw_name: &str, reader: impl Read) -> Upload {
    let mut tmp = None;
    let result = store(rules, raw_name, reader, &mut tmp);
    if let Err(err) = &result {
        if let Some(tmp) = tmp {
            let _ = fs::remove_file(tmp);
        }
        match err {
            BodyError::Io(err) => eprintln!("[compartir] subida cortada: {err}"),
            BodyError::Save(err) => eprintln!("[compartir] no se pudo guardar {raw_name}: {err}"),
            _ => {}
        }
    }
    let sent_as = raw_name.rsplit(['/', '\\']).next().unwrap_or("").to_owned();
    Upload { sent_as, result }
}

fn saved_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Archivos de un form-data: cada parte con nombre de archivo es uno; lo demás se ignora
fn receive_form(rules: &Rules, reader: impl Read, boundary: &str) -> (Vec<Upload>, bool) {
    let mut form = Multipart::new(reader, boundary);
    let mut uploads = Vec::new();
    loop {
        match form.next_part() {
            Ok(Some(part)) => {
                let Some(filename) = part.filename.filter(|f| !f.is_empty()) else { continue };
                if uploads.len() >= MAX_FILES {
                    uploads.push(Upload { sent_as: filename, result: Err(BodyError::TooMany) });
                    continue;
                }
                let upload = save_upload(rules, &filename, form.body());
                // Cortado a mitad de un archivo: lo que venga detrás tampoco llegará
                let cut = matches!(upload.result, Err(BodyError::Io(_)));
                uploads.push(upload);
                if cut {
                    return (uploads, false);
                }
            }
            Ok(None) => return (uploads, true),
            Err(err) => {
                eprintln!("[compartir] formulario inválido: {err}");
                return (uploads, false);
            }
        }
    }
}

/// Respuesta corta para el aviso de HTTP Shortcuts: "✓ 3 imágenes enviadas a la PC"...
fn summary(uploads: &[Upload], max_mb: u32) -> String {
    let saved: Vec<&Stored> = uploads.iter().filter_map(|u| u.result.as_ref().ok()).collect();
    let failed: Vec<&Upload> = uploads.iter().filter(|u| u.result.is_err()).collect();
    let reason = |u: &Upload| u.result.as_ref().err().map(|e| e.short(max_mb)).unwrap_or_default();
    let sent = match (saved.len(), saved.iter().all(|s| s.image)) {
        (1, true) => "✓ 1 imagen enviada a la PC".to_owned(),
        (1, false) => "✓ 1 archivo enviado a la PC".to_owned(),
        (n, true) => format!("✓ {n} imágenes enviadas a la PC"),
        (n, false) => format!("✓ {n} archivos enviados a la PC"),
    };
    match (saved.len(), failed.as_slice()) {
        (0, []) => "✗ No llegó ningún archivo".into(),
        (_, []) => sent,
        (0, [one]) => format!("✗ {}: {}", one.sent_as, reason(one)),
        (0, [first, ..]) => format!("✗ No se envió ninguno: {}", reason(first)),
        (_, [one]) => format!("{sent}\n✗ {}: {}", one.sent_as, reason(one)),
        (_, [first, rest @ ..]) => format!("{sent}\n✗ {} no: {}", rest.len() + 1, reason(first)),
    }
}

fn upload_files(share: &Arc<Share>, mut req: Request) {
    let settings = share.settings();
    let rules = Rules::of(share, &settings);
    let text = wants_text(&req);
    let boundary = header(&req, "Content-Type").and_then(multipart::boundary);
    let raw_name = header(&req, "X-File-Name").map(percent_decode).unwrap_or_default();

    // Un solo archivo en el cuerpo: si ya se sabe que no cabe, ni se lee
    if boundary.is_none() && req.body_length().is_some_and(|len| len as u64 > rules.max) {
        let error = BodyError::TooBig;
        return respond_error(req, error.status(), json!({ "error": error.message(settings.max_mb) }));
    }

    let (uploads, complete) = match &boundary {
        Some(boundary) => receive_form(&rules, req.as_reader(), boundary),
        None => (vec![save_upload(&rules, &raw_name, req.as_reader())], true),
    };

    let saved: Vec<&Stored> = uploads.iter().filter_map(|u| u.result.as_ref().ok()).collect();
    let first_error = uploads.iter().find_map(|u| u.result.as_ref().err());
    let status = match (saved.len(), first_error) {
        (0, Some(err)) => err.status(),
        (0, None) => 400,
        _ => 201,
    };
    for stored in &saved {
        println!("[compartir] recibido {} ({})", stored.path.display(), size_label(stored.size));
    }
    let nothing = || "No llegó ningún archivo".to_owned();

    if text {
        respond_text(req, status, &summary(&uploads, settings.max_mb));
    } else if boundary.is_none() {
        // Un solo archivo (la página del teléfono): { name, size, image } o { error }
        match (saved.first(), first_error) {
            (Some(stored), _) => respond_json(req, status, json!({ "name": saved_name(&stored.path), "size": stored.size, "image": stored.image })),
            (None, err) => respond_json(req, status, json!({ "error": err.map_or_else(nothing, |e| e.message(settings.max_mb)) })),
        }
    } else {
        let files: Vec<Value> = saved.iter().map(|s| json!({ "name": saved_name(&s.path), "size": s.size, "image": s.image })).collect();
        let errors: Vec<Value> = uploads
            .iter()
            .filter_map(|u| u.result.as_ref().err().map(|e| json!({ "name": u.sent_as, "error": e.message(settings.max_mb) })))
            .collect();
        let mut body = json!({ "files": files, "errors": errors, "complete": complete });
        if saved.is_empty() {
            body["error"] = json!(first_error.map_or_else(nothing, |e| e.message(settings.max_mb)));
        }
        respond_json(req, status, body);
    }

    for upload in uploads {
        if let Ok(Stored { path, size, image }) = upload.result {
            let name = saved_name(&path);
            share.received(Item { id: new_id(), path, name, size, at: now_ms(), temp: false, image });
        }
    }
}

/// Tipo de lo que no es una imagen, por su extensión, y si el navegador lo puede mostrar sin
/// peligro (audio, vídeo y texto); el resto se descarga
fn media_type(name: &str) -> (&'static str, bool) {
    let ext = name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "mp4" | "m4v" => ("video/mp4", true),
        "webm" => ("video/webm", true),
        "mov" => ("video/quicktime", true),
        "3gp" => ("video/3gpp", true),
        "mp3" => ("audio/mpeg", true),
        "m4a" => ("audio/mp4", true),
        "aac" => ("audio/aac", true),
        "ogg" | "oga" | "opus" => ("audio/ogg", true),
        "wav" => ("audio/wav", true),
        "flac" => ("audio/flac", true),
        "txt" | "log" | "md" => ("text/plain; charset=utf-8", true),
        "mkv" => ("video/x-matroska", false),
        "pdf" => ("application/pdf", false),
        "zip" => ("application/zip", false),
        "7z" => ("application/x-7z-compressed", false),
        "rar" => ("application/vnd.rar", false),
        "apk" => ("application/vnd.android.package-archive", false),
        "csv" => ("text/csv", false),
        "json" => ("application/json", false),
        "doc" => ("application/msword", false),
        "docx" => ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", false),
        "xls" => ("application/vnd.ms-excel", false),
        "xlsx" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", false),
        "ppt" => ("application/vnd.ms-powerpoint", false),
        "pptx" => ("application/vnd.openxmlformats-officedocument.presentationml.presentation", false),
        _ => ("application/octet-stream", false),
    }
}

fn serve_file(share: &Share, req: Request, id: &str) {
    let Some(item) = share.offered(id) else { return respond_empty(req, 404) };
    let thumb = query_param(req.url(), "thumb") == Some("1");
    let download = query_param(req.url(), "download") == Some("1");
    let cache = h("Cache-Control", "private, max-age=86400");
    // Aunque algo se abra en el navegador, nunca con el origen de la página (y su token)
    let sandbox = h("Content-Security-Policy", "sandbox");

    if thumb && !download {
        let Some(preview) = share.preview(id) else {
            // Sin miniatura: una imagen va entera (HEIC...); el resto no tiene
            if !item.image {
                return respond_empty(req, 404);
            }
            return serve_original(req, &item, download, cache, sandbox);
        };
        let res = Response::from_data(preview.0.clone())
            .with_header(h("Content-Type", preview.1))
            .with_header(cache)
            .with_header(sandbox)
            .with_header(h("X-Content-Type-Options", "nosniff"));
        let _ = req.respond(res);
        return;
    }
    serve_original(req, &item, download, cache, sandbox);
}

fn serve_original(req: Request, item: &Item, download: bool, cache: tiny_http::Header, sandbox: tiny_http::Header) {
    // Una imagen, por el contenido actual del archivo (pudo cambiar desde que se ofreció); el
    // resto, por su extensión
    let Ok(mut file) = File::open(&item.path) else { return respond_empty(req, 404) };
    let mut head = [0u8; HEAD];
    let kind = read_head(&mut file, &mut head).ok().and_then(|n| sniff(&head[..n]));
    if file.seek(SeekFrom::Start(0)).is_err() {
        return respond_empty(req, 404);
    }
    let (mime, inline) = kind.map_or_else(|| media_type(&item.name), |kind| (kind.mime, true));

    let mut res = Response::from_file(file)
        .with_header(h("Content-Type", mime))
        .with_header(cache)
        .with_header(sandbox)
        .with_header(h("X-Content-Type-Options", "nosniff"));
    if download || !inline {
        res = res.with_header(h("Content-Disposition", &content_disposition(&item.name)));
    }
    let _ = req.respond(res);
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("my-dock-share-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// PNG de verdad (para probar miniaturas y subidas)
    fn png_bytes(w: u32, h: u32) -> Vec<u8> {
        let image = RgbaImage::from_pixel(w, h, image::Rgba([200, 30, 90, 255]));
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn sniffs_formats() {
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), Some(JPEG));
        assert_eq!(sniff(&png_bytes(2, 2)), Some(PNG));
        assert_eq!(sniff(b"GIF89a....."), Some(GIF));
        assert_eq!(sniff(b"RIFF\x10\0\0\0WEBPVP8 "), Some(WEBP));
        assert_eq!(sniff(b"BM\x36\0\0\0\0\0\0\0\x36\0\0\0"), Some(BMP));
        assert_eq!(sniff(b"\0\0\0\x18ftypheic\0\0\0\0mif1heic"), Some(HEIC));
        assert_eq!(sniff(b"\0\0\0\x1cftypmif1\0\0\0\0mif1avifmiaf"), Some(AVIF));
        assert_eq!(sniff(b"\0\0\0\x1cftypavif\0\0\0\0"), Some(AVIF));
        // Otros contenedores ISO (vídeo) no son imágenes
        assert_eq!(sniff(b"\0\0\0\x18ftypmp42\0\0\0\0isommp42"), None);
        assert_eq!(sniff(b"<svg xmlns="), None);
        assert_eq!(sniff(b"MZ\x90\0"), None);
        assert_eq!(sniff(b"BM"), None);
        assert_eq!(sniff(b""), None);
    }

    #[test]
    fn file_names() {
        let image = |raw: &str, kind| file_name(raw, Some(kind));
        assert_eq!(image("IMG_0001.HEIC", HEIC), "IMG_0001.heic");
        assert_eq!(image("foto.jpeg", JPEG), "foto.jpeg");
        assert_eq!(image("foto.png", JPEG), "foto.jpg"); // la extensión de una imagen sale del contenido
        assert_eq!(image("virus.exe", PNG), "virus.png");
        assert_eq!(image("..\\..\\Windows\\win.ini", PNG), "win.png");
        assert_eq!(image("../../etc/passwd", PNG), "passwd.png");
        assert_eq!(image("a<b>:c\"d|e?f*.jpg", JPEG), "a_b__c_d_e_f_.jpg");
        assert_eq!(image("  .oculto. .jpg", JPEG), "oculto.jpg");
        assert_eq!(image("CON.jpg", JPEG), "_CON.jpg");
        assert_eq!(image("com1.png", PNG), "_com1.png");
        assert_eq!(image("", PNG), "Imagen del teléfono.png");
        assert_eq!(image(".jpg", JPEG), "jpg.jpg");
        assert_eq!(image("café ☕.webp", WEBP), "café ☕.webp");
        assert_eq!(image(&"x".repeat(300), GIF).len(), MAX_NAME + 4);

        // El resto conserva su extensión (limpia)
        let file = |raw: &str| file_name(raw, None);
        assert_eq!(file("Informe final.PDF"), "Informe final.pdf");
        assert_eq!(file("copia.tar.gz"), "copia.tar.gz");
        assert_eq!(file("..\\..\\notas.txt"), "notas.txt");
        assert_eq!(file("sin extensión"), "sin extensión");
        assert_eq!(file(".bashrc"), "bashrc");
        assert_eq!(file(""), "Archivo del teléfono");
        assert_eq!(file("nota.txt:oculto.exe"), "nota.txt_oculto.exe", "nada de flujos alternativos de NTFS");
        assert_eq!(file("raro.e x e"), "raro.e x e");
        assert_eq!(file("NUL.txt"), "_NUL.txt");
        assert_eq!(file(&format!("a.{}", "x".repeat(20))), format!("a.{}", "x".repeat(20)), "extensión larga: parte del nombre");

        assert_eq!(percent_decode("caf%C3%A9%20%E2%98%95.jpg"), "café ☕.jpg");
        assert_eq!(percent_decode("100%.jpg%2"), "100%.jpg%2");
        assert_eq!(percent_decode("%2"), "%2");
        assert_eq!(content_disposition("café 1.jpg"), "attachment; filename=\"caf_ 1.jpg\"; filename*=UTF-8''caf%C3%A9%201.jpg");
    }

    #[test]
    fn programs() {
        for name in ["setup.exe", "SETUP.EXE", "foto.jpg.exe", "x.bat", "x.ps1", "acceso.lnk", "web.url", "a.msi", "disco.vhdx", "raro.exe. ."] {
            assert!(is_program(Path::new(name)), "{name}");
        }
        for name in ["foto.jpg", "informe.pdf", "app.apk", "copia.zip", "exe", "notas.txt", "sin extensión", "x.exe_"] {
            assert!(!is_program(Path::new(name)), "{name}");
        }
        assert_eq!(media_type("video.MP4"), ("video/mp4", true));
        assert_eq!(media_type("pagina.html"), ("application/octet-stream", false), "nada de HTML con el origen de la página");
        assert_eq!(media_type("dibujo.svg"), ("application/octet-stream", false));
        assert_eq!(media_type("informe.pdf"), ("application/pdf", false));
        assert_eq!(mb_label(25), "25 MB");
        assert_eq!(mb_label(2048), "2 GB");
        assert_eq!(size_label(3 * 1024 * MB), "3.0 GB");
    }

    fn rules(dir: &Path, max: u64, allow_programs: bool) -> Rules {
        Rules { max, allow_programs, images: dir.join("Imágenes"), files: dir.join("Archivos") }
    }

    fn store_one(rules: &Rules, name: &str, body: &[u8]) -> Result<Stored, BodyError> {
        let mut tmp = None;
        let result = store(rules, name, Cursor::new(body), &mut tmp);
        if let Some(tmp) = tmp {
            let _ = fs::remove_file(tmp);
        }
        result
    }

    #[test]
    fn storing() {
        let dir = temp_dir("store");
        let png = png_bytes(64, 64);
        let r = rules(&dir, png.len() as u64, false);
        let leftovers = |folder: &Path| fs::read_dir(folder).map(|e| e.flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".part")).count()).unwrap_or(0);

        // Imagen: a su carpeta, sin marca; justo en el límite cabe
        let stored = store_one(&r, "foto.jpg", &png).ok().unwrap();
        assert!(stored.image);
        assert_eq!(stored.path, dir.join("Imágenes").join("foto.png"));
        assert_eq!(fs::read(&stored.path).unwrap(), png);

        // Otro archivo: a la otra carpeta, con su extensión y marcado como descargado
        let stored = store_one(&r, "notas.txt", b"hola").ok().unwrap();
        assert!(!stored.image);
        assert_eq!((stored.path.clone(), stored.size), (dir.join("Archivos").join("notas.txt"), 4));
        let mut zone = stored.path.into_os_string();
        zone.push(":Zone.Identifier");
        assert_eq!(fs::read_to_string(PathBuf::from(zone)).unwrap(), "[ZoneTransfer]\r\nZoneId=3\r\n");

        // Rechazos, sin dejar restos
        assert!(matches!(store_one(&r, "grande.bin", &vec![7; png.len() + 1]), Err(BodyError::TooBig)));
        assert!(matches!(store_one(&r, "vacío.txt", b""), Err(BodyError::Empty)));
        assert!(matches!(store_one(&r, "instalar.exe", b"MZ\x90\0"), Err(BodyError::Program)));
        assert!(matches!(store_one(&r, "foto.jpg.bat", b"@echo off"), Err(BodyError::Program)));
        assert_eq!((leftovers(&dir.join("Imágenes")), leftovers(&dir.join("Archivos"))), (0, 0));
        assert!(!dir.join("Archivos").join("instalar.exe").exists());

        // Con los programas permitidos, sí (y también marcados)
        let stored = store_one(&rules(&dir, 100, true), "instalar.exe", b"MZ\x90\0").ok().unwrap();
        assert_eq!(stored.path.file_name().unwrap(), "instalar.exe");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unique_names() {
        let dir = temp_dir("place");
        for expected in ["foto.jpg", "foto (1).jpg", "foto (2).jpg"] {
            let tmp = dir.join("x.part");
            fs::write(&tmp, expected).unwrap();
            let path = place(&tmp, &dir, "foto.jpg").unwrap();
            assert_eq!(path.file_name().unwrap(), expected);
            assert_eq!(fs::read_to_string(&path).unwrap(), expected);
            assert!(!tmp.exists());
        }
        let tmp = dir.join("x.part");
        fs::write(&tmp, "a").unwrap();
        fs::write(dir.join("LEEME"), "b").unwrap();
        assert_eq!(place(&tmp, &dir, "LEEME").unwrap().file_name().unwrap(), "LEEME (1)");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn settings_patch() {
        let s = Settings::default().merged(&json!({ "enabled": true, "maxMb": 99999, "keepHours": 0, "folder": "C:\\Windows", "allowPrograms": true }));
        assert!(s.enabled && s.allow_programs);
        assert_eq!(s.max_mb, 4096);
        assert_eq!(s.keep_hours, 0);
        assert_eq!(s.folder, None, "la carpeta solo se elige con el diálogo");
        assert!(!Settings::default().allow_programs, "los programas, rechazados de fábrica");
        let saved = Settings::from_saved(&json!({ "folder": "D:\\Fotos", "filesFolder": "D:\\Archivos", "copy": true }));
        assert_eq!(saved.folder.as_deref(), Some("D:\\Fotos"));
        assert_eq!(saved.files_folder.as_deref(), Some("D:\\Archivos"));
        assert!(saved.copy);
        assert_eq!(Settings::from_saved(&json!({ "folder": "relativa" })).folder, None);
        let reset = saved.merged(&json!({ "folder": null, "filesFolder": null }));
        assert_eq!((reset.folder, reset.files_folder), (None, None));
    }

    pub(crate) fn folders(dir: &Path) -> Folders {
        Folders { images: dir.join("Recibidas"), files: dir.join("Archivos") }
    }

    #[test]
    fn offer_and_preview() {
        let dir = temp_dir("offer");
        let changes = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&changes);
        let share = Share::new(&dir, folders(&dir), move |_| _ = counter.fetch_add(1, Ordering::SeqCst), |_| {});

        let image = dir.join("captura.png");
        fs::write(&image, png_bytes(800, 400)).unwrap();
        let text = dir.join("notas.txt");
        fs::write(&text, "hola").unwrap();
        // Cualquier archivo; las carpetas y lo que no existe, no
        assert_eq!(share.offer(&[image.clone(), text.clone(), dir.join("no-existe.png"), dir.join("Recibidas")]), (2, 2));
        // Volver a ofrecerla no la duplica
        assert_eq!(share.offer(std::slice::from_ref(&image)), (1, 0));
        let state = share.state();
        let offered = state["offered"].as_array().unwrap();
        assert_eq!(offered.len(), 2);
        assert_eq!((offered[0]["name"].as_str(), offered[0]["image"].as_bool()), (Some("captura.png"), Some(true)));
        assert_eq!((offered[1]["name"].as_str(), offered[1]["image"].as_bool()), (Some("notas.txt"), Some(false)));
        assert!(changes.load(Ordering::SeqCst) >= 2);

        let id = offered[0]["id"].as_str().unwrap().to_owned();
        let preview = share.preview(&id).unwrap();
        assert_eq!(preview.1, "image/jpeg");
        let thumb = image::load_from_memory(&preview.0).unwrap();
        assert_eq!((thumb.width(), thumb.height()), (THUMB_SIZE, THUMB_SIZE / 2));
        assert!(share.preview(offered[1]["id"].as_str().unwrap()).is_none(), "un texto no tiene miniatura");
        assert!(share.preview("0".repeat(32).as_str()).is_none());

        // Se guarda en disco y se vuelve a leer
        drop(share);
        let share = Share::new(&dir, folders(&dir), |_| {}, |_| {});
        assert_eq!(share.state()["offered"][0]["id"], id.as_str());
        assert_eq!(share.state()["filesFolder"], json!(dir.join("Archivos")));
        share.remove(None);
        assert!(share.state()["offered"].as_array().unwrap().is_empty());
        assert!(image.exists() && text.exists(), "quitarlos de la lista no borra los archivos del usuario");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn notification_text() {
        let item = |name: &str, folder: &str, image| Item {
            id: "a".repeat(32),
            path: PathBuf::from(folder).join(name),
            name: name.into(),
            size: 2_500_000,
            at: 0,
            temp: false,
            image,
        };
        let batch = |items: &[Item]| {
            let mut batch = Batch::default();
            for it in items {
                batch.count += 1;
                batch.images += usize::from(it.image);
                let folder = it.path.parent().unwrap().to_owned();
                if !batch.folders.contains(&folder) {
                    batch.folders.push(folder);
                }
            }
            batch
        };
        let photo = item("foto.jpg", "C:\\Users\\x\\Pictures\\My Dock", true);
        let pdf = item("informe.pdf", "C:\\Users\\x\\Downloads\\My Dock", false);

        let one = received_notification(&batch(std::slice::from_ref(&photo)), &photo, false);
        assert_eq!(one["title"], "Imagen recibida");
        assert_eq!(one["message"], "foto.jpg · 2.4 MB");
        assert_eq!(one["share"], json!({ "id": photo.id, "reveal": false, "image": true }));
        let one = received_notification(&batch(std::slice::from_ref(&pdf)), &pdf, true);
        assert_eq!(one["title"], "Archivo recibido");
        assert_eq!(one["message"], "informe.pdf · 2.4 MB · copiado al portapapeles");

        let many = received_notification(&batch(&[photo.clone(), photo.clone(), photo.clone()]), &photo, true);
        assert_eq!(many["title"], "3 imágenes recibidas");
        assert_eq!(many["message"], "En la carpeta My Dock · lo último, en el portapapeles");
        assert_eq!(many["share"]["reveal"], true, "varios: el último, en su carpeta");
        let mixed = received_notification(&batch(&[photo.clone(), pdf.clone()]), &pdf, false);
        assert_eq!(mixed["title"], "2 archivos recibidos");
        assert_eq!(mixed["message"], "Las imágenes y el resto, cada uno en su carpeta");
    }
}
