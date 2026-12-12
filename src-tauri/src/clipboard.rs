//! Historial del portapapeles: port de electron/clipboard.cjs.
//!
//! Solo en memoria: nunca se escribe a disco y se pierde al cerrar el dock. El helper (módulo
//! "clipboard") avisa de cada cambio y de si la app que copió pidió no guardarlo (gestores de
//! contraseñas); el contenido se lee aquí, con arboard (lo que usa el plugin de portapapeles de
//! Tauri por debajo).
//!
//! El historial (`History`) no toca el portapapeles: así se puede probar sin pisar el del usuario.

use crate::helper::Helper;
use crate::notifications::now_ms;
use base64::Engine;
use image::{RgbaImage, imageops::FilterType};
use serde_json::{Value, json};
use std::borrow::Cow;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const DOCK: &str = "dock";
const MAX_ITEMS: usize = 30; // sin contar los fijados
const MAX_PINNED: usize = 20;
const MAX_TEXT: usize = 20_000; // un texto enorme se recorta en el historial
const THUMB_WIDTH: u32 = 320;
const READ_DELAY: Duration = Duration::from_millis(120); // algunas apps escriben en varios pasos
const PASTE_EXTRA: Duration = Duration::from_millis(60);
const MAX_PASTE_DELAY_MS: f64 = 1000.0;

// --- Contenido -----------------------------------------------------------------------------------

enum Content {
    Text(String),
    /// La imagen completa (RGBA) se guarda para poder volver a copiarla; la UI solo ve la miniatura
    Image { rgba: Vec<u8>, width: usize, height: usize, thumb: String },
}

struct Entry {
    id: String,
    content: Content,
    /// Identifica el mismo contenido copiado dos veces
    key: String,
    at: u64,
    pinned: bool,
}

impl Entry {
    /// Lo que ve la UI (sin la imagen completa)
    fn public(&self) -> Value {
        match &self.content {
            Content::Text(text) => json!({ "id": self.id, "kind": "text", "text": text, "at": self.at, "pinned": self.pinned }),
            Content::Image { width, height, thumb, .. } => json!({
                "id": self.id, "kind": "image", "thumb": thumb, "width": width, "height": height, "at": self.at, "pinned": self.pinned,
            }),
        }
    }
}

fn text_content(raw: &str) -> Option<(Content, String)> {
    let text = raw.replace("\r\n", "\n");
    if text.trim().is_empty() {
        return None;
    }
    let clipped: String = text.chars().take(MAX_TEXT).collect();
    let key = format!("t:{clipped}");
    Some((Content::Text(clipped), key))
}

/// Imagen RGBA -> contenido con miniatura PNG (data URL) y huella de la miniatura: reconoce la
/// misma imagen copiada dos veces sin comparar megas de píxeles
fn image_content(width: usize, height: usize, rgba: Vec<u8>) -> Option<(Content, String)> {
    let image = RgbaImage::from_raw(u32::try_from(width).ok()?, u32::try_from(height).ok()?, rgba)?;
    let thumb = if image.width() > THUMB_WIDTH {
        let h = (u64::from(image.height()) * u64::from(THUMB_WIDTH) / u64::from(image.width())).max(1) as u32;
        image::imageops::resize(&image, THUMB_WIDTH, h, FilterType::Triangle)
    } else {
        image.clone()
    };

    let mut hasher = DefaultHasher::new();
    (thumb.width(), thumb.height()).hash(&mut hasher);
    thumb.as_raw().hash(&mut hasher);
    let key = format!("i:{:016x}", hasher.finish());

    let mut png = Cursor::new(Vec::new());
    thumb.write_to(&mut png, image::ImageFormat::Png).ok()?;
    let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.get_ref()));

    Some((Content::Image { rgba: image.into_raw(), width, height, thumb: url }, key))
}

// --- Historial -----------------------------------------------------------------------------------

#[derive(Default)]
struct History(Vec<Entry>);

impl History {
    /// Nuevo contenido arriba; si ya estaba, sube (y conserva su id y si estaba fijado)
    fn add(&mut self, content: Content, key: String, at: u64) {
        let existing = self.0.iter().position(|e| e.key == key).map(|i| self.0.remove(i));
        let (id, pinned) = existing.map_or_else(|| (uuid::Uuid::new_v4().to_string(), false), |e| (e.id, e.pinned));
        self.0.insert(0, Entry { id, content, key, at, pinned });

        // Recorta los no fijados más antiguos
        let mut unpinned = 0;
        self.0.retain(|e| {
            if e.pinned {
                return true;
            }
            unpinned += 1;
            unpinned <= MAX_ITEMS
        });
    }

    fn find(&self, id: &str) -> Option<&Entry> {
        self.0.iter().find(|e| e.id == id)
    }

    /// false si no existe o ya hay demasiados fijados
    fn pin(&mut self, id: &str, pinned: bool) -> bool {
        let full = self.0.iter().filter(|e| e.pinned).count() >= MAX_PINNED;
        match self.0.iter_mut().find(|e| e.id == id) {
            Some(_) if pinned && full => false,
            Some(entry) => {
                entry.pinned = pinned;
                true
            }
            None => false,
        }
    }

    fn remove(&mut self, id: &str) {
        self.0.retain(|e| e.id != id);
    }

    /// Vacía el historial; los fijados se quedan
    fn clear(&mut self) {
        self.0.retain(|e| e.pinned);
    }

    fn public(&self) -> Value {
        Value::Array(self.0.iter().map(Entry::public).collect())
    }
}

// --- Portapapeles del sistema --------------------------------------------------------------------

fn read() -> Option<(Content, String)> {
    let mut clipboard = arboard::Clipboard::new().ok()?;
    if let Some(text) = clipboard.get_text().ok().and_then(|t| text_content(&t)) {
        return Some(text);
    }
    // Archivos, formatos propios de una app...: no hay nada que guardar
    let image = clipboard.get_image().ok()?;
    image_content(image.width, image.height, image.bytes.into_owned())
}

fn write(content: &Content) -> bool {
    let Ok(mut clipboard) = arboard::Clipboard::new() else { return false };
    match content {
        Content::Text(text) => clipboard.set_text(text.as_str()).is_ok(),
        Content::Image { rgba, width, height, .. } => clipboard
            .set_image(arboard::ImageData { width: *width, height: *height, bytes: Cow::Borrowed(rgba) })
            .is_ok(),
    }
}

// --- Módulo --------------------------------------------------------------------------------------

pub struct Clipboard {
    helper: Arc<Helper>,
    history: Mutex<History>,
    /// Lo activa la UI: con la píldora desactivada no se guarda nada
    enabled: AtomicBool,
    /// Avisa al hilo de lectura; agrupa los avisos seguidos (READ_DELAY)
    changed: Mutex<Sender<()>>,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

/// Se suscribe al módulo "clipboard" del helper; hay que llamarlo antes de `helper.start()`
pub fn start(app: AppHandle, helper: &Arc<Helper>) -> Arc<Clipboard> {
    let (tx, rx) = mpsc::channel::<()>();
    let module = Arc::new(Clipboard {
        helper: Arc::clone(helper),
        history: Mutex::default(),
        enabled: AtomicBool::new(false),
        changed: Mutex::new(tx),
        on_change: Box::new(move |list| {
            let _ = app.emit_to(DOCK, "clipboard:changed", list);
        }),
    });

    // Hilo de lectura: espera un aviso y a que el portapapeles deje de cambiar READ_DELAY
    let reader = Arc::clone(&module);
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(READ_DELAY) {
                    Ok(()) => continue,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            reader.capture();
        }
    });

    let m = Arc::clone(&module);
    helper.on("clipboard", move |msg| {
        // skip: contraseñas y similares, ni se lee
        if msg["type"] == "changed" && m.enabled.load(Ordering::Acquire) && msg["skip"] != true {
            let _ = m.changed.lock().unwrap().send(());
        }
    });
    module
}

impl Clipboard {
    fn emit(&self, history: &History) {
        (self.on_change)(history.public());
    }

    fn capture(&self) {
        if !self.enabled.load(Ordering::Acquire) {
            return;
        }
        // Si otra app tiene el portapapeles abierto se pierde este cambio: no pasa nada
        let Some((content, key)) = read() else { return };
        let mut history = self.history.lock().unwrap();
        history.add(content, key, now_ms());
        self.emit(&history);
    }

    pub fn list(&self) -> Value {
        self.history.lock().unwrap().public()
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Release);
        if !enabled {
            // Desactivado: no queda nada guardado, ni los fijados
            let mut history = self.history.lock().unwrap();
            history.0.clear();
            self.emit(&history);
        }
    }

    /// Vuelve a copiar un elemento; el aviso del cambio lo sube arriba
    pub fn copy(&self, id: &str) -> bool {
        let history = self.history.lock().unwrap();
        history.find(id).is_some_and(|e| write(&e.content))
    }

    /// Lo copia y pulsa Ctrl+V en la app activa (tras `delay_ms`, para que recupere el foco)
    pub fn paste(self: &Arc<Self>, id: &str, delay_ms: f64) -> bool {
        if !self.copy(id) {
            return false;
        }
        let delay = Duration::from_millis(delay_ms.clamp(0.0, MAX_PASTE_DELAY_MS) as u64) + PASTE_EXTRA;
        let helper = Arc::clone(&self.helper);
        std::thread::spawn(move || {
            std::thread::sleep(delay);
            helper.send("clipboard", "paste");
        });
        true
    }

    pub fn pin(&self, id: &str, pinned: bool) {
        let mut history = self.history.lock().unwrap();
        if history.pin(id, pinned) {
            self.emit(&history);
        }
    }

    pub fn remove(&self, id: &str) {
        let mut history = self.history.lock().unwrap();
        history.remove(id);
        self.emit(&history);
    }

    pub fn clear(&self) {
        let mut history = self.history.lock().unwrap();
        history.clear();
        self.emit(&history);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(h: &mut History, s: &str) {
        let (content, key) = text_content(s).unwrap();
        h.add(content, key, 0);
    }

    fn texts(h: &History) -> Vec<String> {
        h.0.iter().filter_map(|e| if let Content::Text(t) = &e.content { Some(t.clone()) } else { None }).collect()
    }

    #[test]
    fn text_rules() {
        assert!(text_content("  \r\n ").is_none());
        let (content, key) = text_content("a\r\nb").unwrap();
        assert!(matches!(content, Content::Text(ref t) if t == "a\nb"));
        assert_eq!(key, "t:a\nb");
        let (content, _) = text_content(&"x".repeat(MAX_TEXT + 5)).unwrap();
        assert!(matches!(content, Content::Text(ref t) if t.chars().count() == MAX_TEXT));
    }

    #[test]
    fn history_dedupes_and_trims() {
        let mut h = History::default();
        text(&mut h, "a");
        text(&mut h, "b");
        let id_a = h.0[1].id.clone();
        text(&mut h, "a"); // ya estaba: sube y conserva su id
        assert_eq!(texts(&h), ["a", "b"]);
        assert_eq!(h.0[0].id, id_a);

        // Fijado: sobrevive al recorte y a clear()
        assert!(h.pin(&id_a, true));
        for i in 0..40 {
            text(&mut h, &format!("t{i}"));
        }
        assert_eq!(h.0.len(), MAX_ITEMS + 1);
        assert!(h.find(&id_a).is_some_and(|e| e.pinned));
        assert!(h.find(&h.0[0].id).is_some());
        assert_eq!(texts(&h)[0], "t39");

        h.clear();
        assert_eq!(texts(&h), ["a"]);
        h.remove(&id_a);
        assert!(h.0.is_empty());
        assert!(!h.pin("no-existe", true));
    }

    #[test]
    fn pinned_limit() {
        let mut h = History::default();
        for i in 0..MAX_PINNED + 1 {
            text(&mut h, &format!("p{i}"));
        }
        let ids: Vec<String> = h.0.iter().map(|e| e.id.clone()).collect();
        for id in &ids[..MAX_PINNED] {
            assert!(h.pin(id, true));
        }
        assert!(!h.pin(&ids[MAX_PINNED], true)); // ya hay 20 fijados
        assert!(h.pin(&ids[0], false)); // desfijar siempre se puede
        assert!(h.pin(&ids[MAX_PINNED], true));
    }

    #[test]
    fn images() {
        // 640x10 roja: la miniatura baja a 320x5
        let rgba = [255u8, 0, 0, 255].repeat(640 * 10);
        let (content, key) = image_content(640, 10, rgba.clone()).unwrap();
        let Content::Image { width, height, thumb, rgba: full } = &content else { panic!() };
        assert_eq!((*width, *height), (640, 10));
        assert_eq!(full.len(), 640 * 10 * 4); // la imagen completa se conserva para volver a copiarla
        assert!(thumb.starts_with("data:image/png;base64,"));
        let png = base64::engine::general_purpose::STANDARD.decode(&thumb["data:image/png;base64,".len()..]).unwrap();
        let decoded = image::load_from_memory(&png).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (320, 5));

        // Misma imagen: misma huella; otra: distinta
        assert_eq!(image_content(640, 10, rgba).unwrap().1, key);
        assert_ne!(image_content(640, 10, [0u8, 0, 255, 255].repeat(640 * 10)).unwrap().1, key);
        // Bytes que no cuadran con el tamaño: se descarta
        assert!(image_content(640, 10, vec![0; 12]).is_none());

        // En el historial: la UI ve la miniatura, no los píxeles
        let mut h = History::default();
        h.add(content, key, 7);
        let public = h.public();
        assert_eq!(public[0]["kind"], "image");
        assert_eq!(public[0]["width"], 640);
        assert!(public[0].get("rgba").is_none() && public[0].get("text").is_none());
    }

    /// Lee el portapapeles real sin escribirlo ni mostrar su contenido:
    ///   cargo test --lib clipboard -- --ignored --nocapture
    #[test]
    #[ignore = "lee el portapapeles del sistema"]
    fn read_system_clipboard() {
        match read() {
            Some((Content::Text(t), _)) => println!("portapapeles: texto de {} caracteres", t.chars().count()),
            Some((Content::Image { width, height, thumb, .. }, _)) => {
                println!("portapapeles: imagen {width}x{height}, miniatura de {} bytes", thumb.len())
            }
            None => println!("portapapeles: vacío o con un formato que no se guarda"),
        }
    }
}
