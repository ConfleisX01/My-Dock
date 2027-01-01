//! El fondo de pantalla, para el tema Vidrio Esmerilado.
//!
//! El contenido web de una ventana transparente no ve lo que hay detrás de ella: `backdrop-filter`
//! solo desenfoca la propia página. Así que se pinta el fondo de pantalla debajo de cada superficie,
//! en su sitio exacto, y es eso lo que se desenfoca (ver index.css, [data-material="frost"]).
//!
//! - Primero se captura lo que se ve en la ventana del fondo del escritorio, aunque la tapen otras
//!   (PrintWindow): es donde dibujan los fondos animados (Wallpaper Engine, Lively...), y con ellos
//!   el fondo de Windows es una imagen negra de relleno. Sin los iconos (van en otra ventana) ni las
//!   ventanas de encima.
//! - Si no hay esa ventana o sale negra, se dibuja el fondo de cada monitor como lo pinta Windows:
//!   su imagen (IDesktopWallpaper), su ajuste (rellenar, ajustar, expandir, centrar, mosaico o
//!   extender) y el color de detrás.
//! - A media resolución (el lado largo, como mucho MAX_SIDE): siempre se ve desenfocado.
//! - Se sirve en http://dockwall.localhost/<monitor>?v=<versión>, solo a las ventanas del dock.
//! - Mientras el tema está puesto se mira cada WATCH si cambió algo (otra imagen, la presentación,
//!   las pantallas) y, si cambió, se vuelve a dibujar y se avisa a las ventanas ("dock:wallpaper").
//!   Un fondo animado no avisa al cambiar: se vuelve a capturar al elegir el tema o con «Capturar el
//!   fondo otra vez». Con otro tema se suelta todo.

use crate::display::{self, Monitor, Rect};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::{self, FilterType};
use image::{DynamicImage, ImageReader, Rgb, RgbImage};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleBitmap, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC,
    GetDIBits, HDC, ReleaseDC, SelectObject,
};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize};
use windows::Win32::UI::Shell::{DesktopWallpaper, IDesktopWallpaper};
use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, FindWindowExW, GetWindowRect, IsWindowVisible, PW_RENDERFULLCONTENT};
use windows::core::{BOOL, PCWSTR, PWSTR, w};

// PrintWindow es de user32; el crate `windows` la pone en Win32_Storage_Xps, una característica
// enorme para una sola función
#[link(name = "user32")]
unsafe extern "system" {
    fn PrintWindow(window: HWND, dc: HDC, flags: u32) -> BOOL;
}

pub const SCHEME: &str = "dockwall";
/// El lado más largo de cada imagen, en píxeles
const MAX_SIDE: f64 = 1280.0;
const QUALITY: u8 = 80;
/// Mientras el tema está puesto, cada cuánto se mira si cambió el fondo
const WATCH: Duration = Duration::from_secs(8);
/// Dos «hazlo otra vez» seguidos (al elegir el tema lo piden varias ventanas) valen por uno
const FRESH_AGAIN: Duration = Duration::from_millis(1500);
/// La captura del escritorio más grande que se acepta (lado, en píxeles)
const MAX_DESKTOP: i32 = 16384;

/// Cómo se ajusta la imagen al monitor (Configuración › Personalización › Fondo)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Fit {
    Center,
    Tile,
    Stretch,
    Fit,
    Fill,
    /// Extender: una imagen para todos los monitores juntos
    Span,
}

/// Lo que dice Windows del fondo
#[derive(Clone, Debug, Default)]
struct Layout {
    /// Cada monitor (su rectángulo en píxeles físicos) con su imagen
    monitors: Vec<(Rect, Option<PathBuf>)>,
    fit: Option<Fit>,
    /// Color de detrás (con Ajustar o Centrar se ve alrededor)
    color: [u8; 3],
}

fn take_text(text: PWSTR) -> Option<String> {
    if text.is_null() {
        return None;
    }
    let value = unsafe { text.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(text.0 as *const c_void)) };
    value
}

fn fit_of(position: i32) -> Fit {
    match position {
        0 => Fit::Center,
        1 => Fit::Tile,
        2 => Fit::Stretch,
        3 => Fit::Fit,
        5 => Fit::Span,
        _ => Fit::Fill,
    }
}

fn read_layout_com() -> Option<Layout> {
    let wallpaper: IDesktopWallpaper = unsafe { CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL) }.ok()?;
    let count = unsafe { wallpaper.GetMonitorDevicePathCount() }.ok()?;
    let mut monitors = Vec::new();
    for index in 0..count.min(16) {
        let Ok(raw) = (unsafe { wallpaper.GetMonitorDevicePathAt(index) }) else { continue };
        let id = PCWSTR(raw.0);
        // Falla con un monitor apagado o desconectado: ese no cuenta
        let rect = unsafe { wallpaper.GetMonitorRECT(id) };
        let path = unsafe { wallpaper.GetWallpaper(id) }.ok().and_then(take_text).filter(|p| !p.trim().is_empty()).map(PathBuf::from);
        unsafe { CoTaskMemFree(Some(raw.0 as *const c_void)) };
        if let Ok(rect) = rect {
            monitors.push((Rect::from(rect), path));
        }
    }
    let fit = unsafe { wallpaper.GetPosition() }.ok().map(|p| fit_of(p.0));
    let color = unsafe { wallpaper.GetBackgroundColor() }.map_or([0, 0, 0], |c| [(c.0 & 0xff) as u8, ((c.0 >> 8) & 0xff) as u8, ((c.0 >> 16) & 0xff) as u8]);
    Some(Layout { monitors, fit, color })
}

/// En un hilo con su COM (de un solo hilo, como el Explorador)
fn read_layout() -> Layout {
    let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let layout = read_layout_com().unwrap_or_default();
    if com.is_ok() {
        unsafe { CoUninitialize() };
    }
    layout
}

/// La copia del fondo que guarda Windows (JPEG sin extensión): sirve si la imagen original no se
/// puede leer (otro formato, una presentación, un archivo que ya no está)
fn transcoded() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var_os("APPDATA")?).join(r"Microsoft\Windows\Themes\TranscodedWallpaper");
    path.is_file().then_some(path)
}

fn stamp(path: &Path) -> Option<(u64, std::time::SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

/// Huella del fondo: si no cambia, la imagen que hay sigue valiendo
fn signature(layout: &Layout, monitors: &[Monitor]) -> String {
    let mut parts: Vec<String> = layout.monitors.iter().map(|(rect, path)| format!("{rect:?}|{path:?}|{:?}", path.as_deref().and_then(stamp))).collect();
    parts.push(format!("{:?}|{:?}|{:?}", layout.fit, layout.color, transcoded().as_deref().and_then(stamp)));
    parts.extend(monitors.iter().map(|m| format!("{}|{:?}|{}", m.id, m.bounds, m.scale)));
    parts.join("\n")
}

// --- Capturar la ventana del fondo --------------------------------------------------------------

unsafe extern "system" fn find_icons(window: HWND, found: LPARAM) -> BOOL {
    if unsafe { FindWindowExW(Some(window), None, w!("SHELLDLL_DefView"), None) }.is_ok() {
        unsafe { *(found.0 as *mut Option<isize>) = Some(window.0 as isize) };
        return BOOL(0); // ya está
    }
    BOOL(1)
}

/// La ventana en la que se dibuja el fondo: la WorkerW que va justo detrás de la de los iconos del
/// escritorio (Windows 10 y 11 hasta 23H2) o la que hay dentro de Progman (11 24H2). Solo existe
/// cuando la crea un fondo animado (o Windows, para una transición); si no, Progman pinta el fondo
/// con los iconos encima y se usa la imagen de Windows
fn desktop_window() -> Option<HWND> {
    let mut icons: Option<isize> = None;
    let _ = unsafe { EnumWindows(Some(find_icons), LPARAM(&mut icons as *mut Option<isize> as isize)) };
    let icons = HWND(icons? as *mut c_void);
    let behind = unsafe { FindWindowExW(None, Some(icons), w!("WorkerW"), None) }.ok();
    let inside = unsafe { FindWindowExW(Some(icons), None, w!("WorkerW"), None) }.ok();
    [behind, inside].into_iter().flatten().find(|&h| unsafe { IsWindowVisible(h) }.as_bool())
}

/// Lo que se ve en la ventana, aunque la tapen otras (DWM la pinta entera, también lo que dibuja con
/// DirectX), y dónde está en la pantalla
fn print_window(window: HWND) -> Option<(Rect, RgbImage)> {
    let mut r = RECT::default();
    unsafe { GetWindowRect(window, &mut r) }.ok()?;
    let at = Rect::from(r);
    let (w, h) = (at.width, at.height);
    if w <= 0 || h <= 0 || w > MAX_DESKTOP || h > MAX_DESKTOP {
        return None;
    }
    let mut pixels = vec![0u8; w as usize * h as usize * 4];
    let lines = unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return None;
        }
        let memory = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, w, h);
        let previous = SelectObject(memory, bitmap.into());
        let printed = PrintWindow(window, memory, PW_RENDERFULLCONTENT).as_bool();
        // GetDIBits pide el mapa de bits fuera del DC
        SelectObject(memory, previous);
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // de arriba abajo
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let lines = if printed { GetDIBits(memory, bitmap, 0, h as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS) } else { 0 };
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        lines
    };
    if lines != h {
        return None;
    }
    // BGRA → RGB
    let rgb: Vec<u8> = pixels.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
    Some((at, RgbImage::from_raw(w as u32, h as u32, rgb)?))
}

/// ¿Hay algo dibujado? Una captura que no funcionó sale negra
fn has_content(image: &RgbImage) -> bool {
    image.pixels().step_by(61).any(|p| p.0.iter().any(|&c| c > 12))
}

/// El trozo de la captura (`at`: dónde está en la pantalla) que cae en el monitor, a su tamaño
/// reducido. None si no lo cubre entero
fn slice(desktop: &RgbImage, at: Rect, monitor: Rect) -> Option<RgbImage> {
    let (x, y) = (monitor.x - at.x, monitor.y - at.y);
    let fits = x >= 0 && y >= 0 && monitor.width > 0 && monitor.height > 0 && x + monitor.width <= at.width && y + monitor.height <= at.height;
    if !fits || desktop.width() as i32 != at.width || desktop.height() as i32 != at.height {
        return None;
    }
    let piece = imageops::crop_imm(desktop, x as u32, y as u32, monitor.width as u32, monitor.height as u32).to_image();
    let (ow, oh, _) = output_size(monitor);
    Some(imageops::resize(&piece, ow, oh, FilterType::Triangle))
}

// --- Dibujar (sin efectos: se prueba suelto) -----------------------------------------------------

/// Tamaño de la imagen de un monitor: el suyo, con el lado largo como mucho MAX_SIDE. Y la escala
fn output_size(bounds: Rect) -> (u32, u32, f64) {
    let long = bounds.width.max(bounds.height).max(1) as f64;
    let k = (MAX_SIDE / long).min(1.0);
    (((bounds.width as f64 * k).round() as u32).max(1), ((bounds.height as f64 * k).round() as u32).max(1), k)
}

/// Dónde cae una imagen de iw×ih en el monitor: (x, y, ancho, alto) en píxeles físicos desde su
/// esquina. `span`: todos los monitores juntos (para Extender)
fn placement(fit: Fit, iw: f64, ih: f64, monitor: Rect, span: Rect) -> (f64, f64, f64, f64) {
    let (w, h) = (monitor.width as f64, monitor.height as f64);
    match fit {
        Fit::Stretch => (0.0, 0.0, w, h),
        Fit::Fill | Fit::Fit => {
            let s = if fit == Fit::Fill { (w / iw).max(h / ih) } else { (w / iw).min(h / ih) };
            let (dw, dh) = (iw * s, ih * s);
            ((w - dw) / 2.0, (h - dh) / 2.0, dw, dh)
        }
        Fit::Center => ((w - iw) / 2.0, (h - ih) / 2.0, iw, ih),
        Fit::Tile => (0.0, 0.0, iw, ih),
        Fit::Span => {
            let (vw, vh) = (span.width as f64, span.height as f64);
            let s = (vw / iw).max(vh / ih);
            let (dw, dh) = (iw * s, ih * s);
            (span.x as f64 + (vw - dw) / 2.0 - monitor.x as f64, span.y as f64 + (vh - dh) / 2.0 - monitor.y as f64, dw, dh)
        }
    }
}

/// El fondo de un monitor tal como se ve, a su tamaño reducido
fn render(image: Option<&DynamicImage>, fit: Fit, monitor: Rect, span: Rect, color: [u8; 3]) -> RgbImage {
    let (ow, oh, k) = output_size(monitor);
    let mut canvas = RgbImage::from_pixel(ow, oh, Rgb(color));
    let Some(image) = image.filter(|i| i.width() > 0 && i.height() > 0) else { return canvas };
    let (x, y, w, h) = placement(fit, image.width() as f64, image.height() as f64, monitor, span);
    let (tw, th) = (((w * k).round() as u32).max(1), ((h * k).round() as u32).max(1));
    // Nunca mucho más grande que el lienzo (una imagen enorme centrada se recorta igual)
    if tw > ow.saturating_mul(16) || th > oh.saturating_mul(16) {
        return canvas;
    }
    let piece = image.resize_exact(tw, th, FilterType::Triangle).to_rgb8();
    if fit == Fit::Tile {
        let mut ty = 0i64;
        while ty < oh as i64 {
            let mut tx = 0i64;
            while tx < ow as i64 {
                imageops::replace(&mut canvas, &piece, tx, ty);
                tx += tw as i64;
            }
            ty += th as i64;
        }
    } else {
        imageops::replace(&mut canvas, &piece, (x * k).round() as i64, (y * k).round() as i64);
    }
    canvas
}

fn load(path: &Path) -> Option<DynamicImage> {
    ImageReader::open(path).ok()?.with_guessed_format().ok()?.decode().ok()
}

fn union(monitors: &[Monitor]) -> Rect {
    let Some(first) = monitors.first() else { return Rect { x: 0, y: 0, width: 1, height: 1 } };
    let (mut x0, mut y0, mut x1, mut y1) = (first.bounds.x, first.bounds.y, first.bounds.x + first.bounds.width, first.bounds.y + first.bounds.height);
    for m in monitors {
        x0 = x0.min(m.bounds.x);
        y0 = y0.min(m.bounds.y);
        x1 = x1.max(m.bounds.x + m.bounds.width);
        y1 = y1.max(m.bounds.y + m.bounds.height);
    }
    Rect { x: x0, y: y0, width: (x1 - x0).max(1), height: (y1 - y0).max(1) }
}

fn overlap(a: &Rect, b: &Rect) -> i64 {
    let w = (a.x + a.width).min(b.x + b.width) - a.x.max(b.x);
    let h = (a.y + a.height).min(b.y + b.height) - a.y.max(b.y);
    if w <= 0 || h <= 0 { 0 } else { w as i64 * h as i64 }
}

/// Imagen de un monitor
struct Shot {
    id: u32,
    bounds: Rect,
    scale: f64,
    jpeg: Arc<Vec<u8>>,
}

/// De dónde salió el fondo
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Source {
    /// La ventana del fondo del escritorio (lo que se ve)
    Desktop,
    /// La imagen de Windows
    Image,
}

/// El fondo de los monitores sacado de la imagen de Windows
fn render_all(monitors: &[&Monitor], all: &[Monitor], layout: &Layout) -> Vec<RgbImage> {
    let span = union(all);
    let fit = layout.fit.unwrap_or(Fit::Fill);
    let fallback = transcoded();
    // Las imágenes que puede usar cada monitor, por orden: la suya y la copia de Windows
    let candidates: Vec<Vec<PathBuf>> = monitors
        .iter()
        .map(|m| {
            let own = layout.monitors.iter().max_by_key(|(rect, _)| overlap(rect, &m.bounds)).filter(|(rect, _)| overlap(rect, &m.bounds) > 0).and_then(|(_, p)| p.clone());
            own.into_iter().chain(fallback.clone()).collect()
        })
        .collect();
    // Cada imagen se lee una vez, y la de respaldo solo si hace falta
    let mut decoded: HashMap<PathBuf, Option<DynamicImage>> = HashMap::new();
    for list in &candidates {
        for path in list {
            let ok = match decoded.get(path) {
                Some(image) => image.is_some(),
                None => {
                    let image = load(path);
                    let ok = image.is_some();
                    decoded.insert(path.clone(), image);
                    ok
                }
            };
            if ok {
                break;
            }
        }
    }
    monitors
        .iter()
        .zip(&candidates)
        .map(|(m, list)| {
            let image = list.iter().find_map(|p| decoded.get(p).and_then(Option::as_ref));
            render(image, fit, m.bounds, span, layout.color)
        })
        .collect()
}

fn capture(monitors: &[Monitor], layout: &Layout) -> (Vec<Shot>, Source) {
    // Lo que se ve de verdad, si se puede; si no (o algún monitor queda fuera), la imagen de Windows
    let desktop = desktop_window().and_then(print_window).filter(|(_, image)| has_content(image));
    let mut canvases: Vec<Option<RgbImage>> = monitors.iter().map(|m| desktop.as_ref().and_then(|(at, image)| slice(image, *at, m.bounds))).collect();
    drop(desktop);
    let source = if canvases.iter().all(Option::is_some) { Source::Desktop } else { Source::Image };
    if source == Source::Image {
        let missing: Vec<&Monitor> = monitors.iter().zip(&canvases).filter(|(_, c)| c.is_none()).map(|(m, _)| m).collect();
        let mut drawn = render_all(&missing, monitors, layout).into_iter();
        for canvas in canvases.iter_mut().filter(|c| c.is_none()) {
            *canvas = drawn.next();
        }
    }
    let shots = monitors
        .iter()
        .zip(canvases)
        .map(|(m, canvas)| {
            let canvas = canvas.unwrap_or_else(|| RgbImage::from_pixel(1, 1, Rgb(layout.color)));
            let mut jpeg = Vec::new();
            if let Err(err) = JpegEncoder::new_with_quality(&mut jpeg, QUALITY).encode_image(&canvas) {
                eprintln!("[wallpaper] no se pudo guardar el fondo de un monitor: {err}");
            }
            Shot { id: m.id, bounds: m.bounds, scale: m.scale, jpeg: Arc::new(jpeg) }
        })
        .collect();
    (shots, source)
}

// --- Servicio ------------------------------------------------------------------------------------

struct Captured {
    version: u64,
    signature: String,
    at: Instant,
    shots: Vec<Shot>,
}

fn public(captured: &Captured) -> Value {
    let monitors: Vec<Value> = captured
        .shots
        .iter()
        .map(|s| {
            json!({
                "id": s.id,
                "x": s.bounds.x,
                "y": s.bounds.y,
                "width": s.bounds.width,
                "height": s.bounds.height,
                "scale": s.scale,
                "url": format!("http://{SCHEME}.localhost/{}?v={}", s.id, captured.version),
            })
        })
        .collect();
    json!({ "version": captured.version, "monitors": monitors })
}

pub struct Wallpaper {
    captured: Mutex<Option<Captured>>,
    /// Una captura a la vez: al cambiar de tema la piden todas las ventanas juntas
    busy: Mutex<()>,
    /// El tema está puesto (alguna ventana lo pidió y nadie lo soltó)
    active: AtomicBool,
    watching: AtomicBool,
    version: AtomicU64,
    on_change: Box<dyn Fn(Value) + Send + Sync>,
}

impl Wallpaper {
    /// `on_change`: el fondo nuevo, para todas las ventanas del dock
    pub fn new(on_change: impl Fn(Value) + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Wallpaper {
            captured: Mutex::new(None),
            busy: Mutex::new(()),
            active: AtomicBool::new(false),
            watching: AtomicBool::new(false),
            version: AtomicU64::new(0),
            on_change: Box::new(on_change),
        })
    }

    /// El fondo de cada monitor (el tema está puesto: se vigila desde ahora). `fresh`: dibujarlo
    /// otra vez aunque no haya cambiado (al elegir el tema). Tarda: nunca desde el hilo principal
    pub fn get(self: &Arc<Self>, fresh: bool) -> Value {
        self.active.store(true, Ordering::SeqCst);
        self.watch();
        self.refresh(fresh)
    }

    /// Si alguna ventana lo está usando (el tema puesto): el salvapantallas lo suelta al irse solo
    /// si antes nadie lo usaba
    pub fn in_use(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    /// Con otro tema: deja de vigilar y suelta las imágenes
    pub fn release(&self) {
        self.active.store(false, Ordering::SeqCst);
        *self.captured.lock().unwrap() = None;
    }

    /// La imagen de un monitor (para el protocolo dockwall)
    pub fn image(&self, id: u32) -> Option<Arc<Vec<u8>>> {
        let captured = self.captured.lock().unwrap();
        captured.as_ref()?.shots.iter().find(|s| s.id == id).map(|s| Arc::clone(&s.jpeg))
    }

    fn refresh(&self, fresh: bool) -> Value {
        let _one_at_a_time = self.busy.lock().unwrap();
        let monitors = display::monitors();
        let layout = read_layout();
        let signature = signature(&layout, &monitors);
        {
            let captured = self.captured.lock().unwrap();
            if let Some(c) = captured.as_ref() {
                let recent = c.at.elapsed() < FRESH_AGAIN;
                if c.signature == signature && (!fresh || recent) {
                    return public(c);
                }
            }
        }
        let started = Instant::now();
        let (shots, source) = capture(&monitors, &layout);
        let version = self.version.fetch_add(1, Ordering::SeqCst) + 1;
        let captured = Captured { version, signature, at: Instant::now(), shots };
        let value = public(&captured);
        let from = if source == Source::Desktop { "la ventana del escritorio" } else { "la imagen de Windows" };
        println!("[wallpaper] fondo de {} monitores listo en {} ms (de {from})", captured.shots.len(), started.elapsed().as_millis());
        *self.captured.lock().unwrap() = Some(captured);
        // Todas las ventanas se ponen al día (también las que no lo pidieron)
        (self.on_change)(value.clone());
        value
    }

    fn watch(self: &Arc<Self>) {
        if self.watching.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = Arc::clone(self);
        thread::spawn(move || {
            loop {
                thread::sleep(WATCH);
                if !me.active.load(Ordering::SeqCst) {
                    me.watching.store(false, Ordering::SeqCst);
                    // Si se volvió a poner justo ahora, se sigue vigilando
                    if me.active.load(Ordering::SeqCst) && !me.watching.swap(true, Ordering::SeqCst) {
                        continue;
                    }
                    break;
                }
                let same = {
                    let monitors = display::monitors();
                    let signature = signature(&read_layout(), &monitors);
                    me.captured.lock().unwrap().as_ref().is_some_and(|c| c.signature == signature)
                };
                if !same {
                    me.refresh(false);
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
        Rect { x, y, width, height }
    }

    /// Mitad izquierda roja y derecha azul
    fn halves(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, _| if x < w / 2 { Rgb([255, 0, 0]) } else { Rgb([0, 0, 255]) }))
    }

    fn close(a: Rgb<u8>, b: [u8; 3]) -> bool {
        a.0.iter().zip(b).all(|(x, y)| x.abs_diff(y) <= 40)
    }

    #[test]
    fn sizes_each_monitor() {
        // El lado largo a 1280 como mucho, sin agrandar nunca
        assert_eq!(output_size(rect(0, 0, 2560, 1440)), (1280, 720, 0.5));
        let (w, h, _) = output_size(rect(0, 0, 1080, 1920));
        assert_eq!((w, h), (720, 1280));
        assert_eq!(output_size(rect(0, 0, 800, 600)), (800, 600, 1.0));
    }

    #[test]
    fn places_like_windows() {
        let m = rect(0, 0, 1000, 500);
        // Rellenar: cubre todo y recorta lo que sobra por igual
        assert_eq!(placement(Fit::Fill, 1000.0, 1000.0, m, m), (0.0, -250.0, 1000.0, 1000.0));
        // Ajustar: cabe entera, centrada
        assert_eq!(placement(Fit::Fit, 1000.0, 1000.0, m, m), (250.0, 0.0, 500.0, 500.0));
        assert_eq!(placement(Fit::Stretch, 10.0, 10.0, m, m), (0.0, 0.0, 1000.0, 500.0));
        assert_eq!(placement(Fit::Center, 200.0, 100.0, m, m), (400.0, 200.0, 200.0, 100.0));
        // Extender sobre dos monitores de 1000×500: la imagen cubre los 2000×500 y a cada uno le
        // toca su mitad
        let span = rect(0, 0, 2000, 500);
        assert_eq!(placement(Fit::Span, 2000.0, 500.0, rect(1000, 0, 1000, 500), span), (-1000.0, 0.0, 2000.0, 500.0));
    }

    #[test]
    fn draws_the_wallpaper() {
        let image = halves(400, 200);
        let m = rect(0, 0, 400, 200);
        let filled = render(Some(&image), Fit::Fill, m, m, [0, 0, 0]);
        assert!(close(*filled.get_pixel(10, 100), [255, 0, 0]) && close(*filled.get_pixel(390, 100), [0, 0, 255]));
        // Ajustar una imagen alta en un monitor ancho: bandas del color de fondo a los lados
        let tall = halves(100, 200);
        let fitted = render(Some(&tall), Fit::Fit, m, m, [0, 255, 0]);
        assert_eq!(*fitted.get_pixel(5, 100), Rgb([0, 255, 0]));
        assert!(close(*fitted.get_pixel(160, 100), [255, 0, 0]));
        // Extender: el monitor de la derecha ve la mitad azul
        let span = rect(0, 0, 800, 200);
        let right = render(Some(&halves(800, 200)), Fit::Span, rect(400, 0, 400, 200), span, [0, 0, 0]);
        assert!(close(*right.get_pixel(200, 100), [0, 0, 255]));
        // Sin imagen: el color de fondo
        assert_eq!(*render(None, Fit::Fill, m, m, [9, 8, 7]).get_pixel(0, 0), Rgb([9, 8, 7]));
        // Mosaico: se repite desde la esquina
        let tiled = render(Some(&halves(100, 100)), Fit::Tile, m, m, [0, 0, 0]);
        assert!(close(*tiled.get_pixel(110, 10), [255, 0, 0]) && close(*tiled.get_pixel(160, 10), [0, 0, 255]));
    }

    #[test]
    fn slices_the_desktop() {
        // Dos monitores de 400×200 lado a lado; el de la izquierda empieza en x = -400
        let at = rect(-400, 0, 800, 200);
        let desktop = halves(800, 200).to_rgb8();
        let left = slice(&desktop, at, rect(-400, 0, 400, 200)).unwrap();
        assert_eq!((left.width(), left.height()), (400, 200));
        assert!(close(*left.get_pixel(200, 100), [255, 0, 0]));
        let right = slice(&desktop, at, rect(0, 0, 400, 200)).unwrap();
        assert!(close(*right.get_pixel(200, 100), [0, 0, 255]));
        // Un monitor que la captura no cubre entero: se dibuja de la imagen de Windows
        assert!(slice(&desktop, at, rect(200, 0, 400, 200)).is_none());
        // Reducido como los demás
        let big = RgbImage::from_pixel(2560, 1440, Rgb([10, 20, 30]));
        assert_eq!(slice(&big, rect(0, 0, 2560, 1440), rect(0, 0, 2560, 1440)).unwrap().dimensions(), (1280, 720));
    }

    #[test]
    fn notices_a_black_capture() {
        assert!(!has_content(&RgbImage::from_pixel(300, 200, Rgb([0, 0, 0]))));
        assert!(has_content(&halves(300, 200).to_rgb8()));
    }

    #[test]
    fn reads_the_position() {
        assert_eq!(fit_of(0), Fit::Center);
        assert_eq!(fit_of(5), Fit::Span);
        assert_eq!(fit_of(42), Fit::Fill);
    }

    /// Dibuja el fondo de verdad (sin guardarlo ni enseñarlo):  cargo test --lib wallpaper -- --ignored --nocapture
    #[test]
    #[ignore = "lee el fondo de pantalla de Windows"]
    fn draws_the_real_wallpaper() {
        let monitors = display::monitors();
        let layout = read_layout();
        println!("monitores de Windows: {} · ajuste {:?} · con imagen: {}", layout.monitors.len(), layout.fit, layout.monitors.iter().filter(|(_, p)| p.is_some()).count());
        // Sin las rutas: solo si se pueden leer
        let readable = layout.monitors.iter().filter(|(_, p)| p.as_deref().and_then(load).is_some()).count();
        println!("imágenes que se pueden leer: {readable} · copia de Windows: {}", transcoded().as_deref().and_then(load).is_some());
        for image in layout.monitors.iter().filter_map(|(_, p)| p.as_deref().and_then(load)).chain(transcoded().as_deref().and_then(load)) {
            let luma = image.to_luma8();
            let (min, max) = luma.pixels().fold((255u8, 0u8), |(lo, hi), p| (lo.min(p.0[0]), hi.max(p.0[0])));
            println!("imagen {}×{} ({:?}): luminancia {min}–{max}", image.width(), image.height(), image.color());
        }
        println!("ventana del fondo del escritorio: {}", desktop_window().is_some());
        if let Some((at, image)) = desktop_window().and_then(print_window) {
            let luma = DynamicImage::ImageRgb8(image).to_luma8();
            let (min, max) = luma.pixels().fold((255u8, 0u8), |(lo, hi), p| (lo.min(p.0[0]), hi.max(p.0[0])));
            println!("captura del escritorio: {}×{} · luminancia {min}–{max}", at.width, at.height);
        }
        let (shots, source) = capture(&monitors, &layout);
        println!("de: {source:?}");
        assert_eq!(shots.len(), monitors.len());
        for s in &shots {
            assert!(s.jpeg.len() > 1000, "imagen vacía");
            // Un color liso (sin imagen) tiene una sola tonalidad
            let pixels = image::load_from_memory(&s.jpeg).unwrap().to_luma8();
            let (min, max) = pixels.pixels().fold((255u8, 0u8), |(lo, hi), p| (lo.min(p.0[0]), hi.max(p.0[0])));
            println!("monitor {} ({}×{}): {} KB · luminancia {min}–{max}", s.id, s.bounds.width, s.bounds.height, s.jpeg.len() / 1024);
        }
    }
}
