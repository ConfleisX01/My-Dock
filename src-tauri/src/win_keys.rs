//! La tecla Windows, con un gancho de teclado de bajo nivel en su propio hilo:
//!
//! - Win+1…Win+9 abren las apps de la barra de tareas propia, en su orden (con Mayús, una ventana
//!   nueva). La barra de Windows se queda esas teclas aunque esté oculta y cuenta por su propio
//!   orden, así que el gancho las coge antes.
//! - Win sola (pulsarla y soltarla sin nada más), Win+S y Win+Q abren el buscador del dock en vez
//!   del menú Inicio y de la búsqueda de Windows. Las demás combinaciones (Win+E, Win+D,
//!   Win+Mayús+S...) siguen siendo de Windows.
//! - Win+L, si se eligió (Configuración › Salvapantallas), abre el salvapantallas en vez de
//!   bloquear el equipo. Windows bloquea con Win+L antes de que el gancho pueda impedirlo: para eso
//!   screensaver.rs desactiva el bloqueo con la directiva de Windows mientras el dock está abierto.
//!
//! Cómo no se abre el menú Inicio: Windows lo abre al soltar Win si lo último que vio fue esa Win
//! (también si se mantuvo pulsada y se repitió). Al bajarla se pulsa una tecla sin significado
//! (VK_NOTHING) y, si hasta soltarla Windows no vio ninguna otra tecla, el soltar de verdad no le
//! llega: en su lugar recibe VK_NOTHING y un soltar simulado, en ese orden y de una vez.
//!
//! Lo simulado pasa sin mirarlo: Ctrl+Esc sigue abriendo el menú Inicio, igual que el botón Inicio
//! de la barra propia cuando el buscador del dock no sustituye al de Windows (taskbar.rs pulsa Win).
//! Con una app abierta como administrador en primer plano, Windows no le pasa las teclas al gancho
//! y todo funciona como siempre.
//!
//! El gancho no hace nada lento: apunta lo que pasó en un canal y otro hilo avisa. Windows lo quita
//! sin avisar si alguna vez tarda en contestar (LowLevelHooksTimeout), así que su hilo va con
//! prioridad alta y el gancho se vuelve a poner cada poco (REFRESH_MS). Solo está puesto mientras
//! alguna de las dos cosas está activada.

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{GetCurrentThread, GetCurrentThreadId, SetThreadPriority, THREAD_PRIORITY_HIGHEST};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, SendInput,
    VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, KillTimer, LLKHF_EXTENDED, LLKHF_INJECTED, LLKHF_UP, MSG, PM_NOREMOVE,
    PeekMessageW, PostThreadMessageW, SetTimer, SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_QUIT, WM_TIMER,
};

/// Una tecla sin significado para Windows: pulsada con Win abajo, evita que al soltar Win se
/// abra el menú Inicio (no llega a ninguna parte)
const VK_NOTHING: VIRTUAL_KEY = VIRTUAL_KEY(0xE8);

/// Sin noticias de la Win que se creía abajo en este tiempo, se da por soltada: con Win+L se
/// bloquea el equipo y su soltar no llega. Mientras está pulsada, Windows la repite cada ~30 ms
/// (la primera vez, como mucho al segundo)
const STALE_MS: u32 = 1_500;

/// Cada cuánto se vuelve a poner el gancho, por si Windows lo quitó: si alguna vez tarda en
/// contestar más de lo que permite LowLevelHooksTimeout (con el equipo muy ocupado), lo quita sin
/// avisar y la tecla Windows vuelve a abrir el menú Inicio. Se pone el nuevo antes de quitar el
/// viejo, así nunca hay un momento sin gancho
const REFRESH_MS: u32 = 30_000;
/// Solo con el teclado quieto: nada pulsado y ninguna tecla en este tiempo
const QUIET_MS: u32 = 2_000;

const LWIN: u32 = VK_LWIN.0 as u32;
const RWIN: u32 = VK_RWIN.0 as u32;
/// Con Win, abren el buscador (las dos abren la búsqueda de Windows)
const SEARCH_KEYS: [u32; 2] = [b'S' as u32, b'Q' as u32];
/// Con Win, bloquea el equipo (o abre el salvapantallas)
const LOCK_KEY: u32 = b'L' as u32;

/// Lo que se avisa desde el gancho
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Event {
    /// Win + número: (posición desde 0, con Mayús)
    Number(usize, bool),
    /// Win sola, Win+S o Win+Q
    Search,
    /// Win+L (con el salvapantallas en su lugar)
    Lock,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Mods {
    win: bool,
    shift: bool,
    /// Ctrl o Alt: esas combinaciones son de Windows
    other: bool,
}

/// Qué está activado
#[derive(Clone, Copy, Debug, Default)]
struct Features {
    numbers: bool,
    search: bool,
    lock: bool,
}

/// Qué hacer con una tecla
#[derive(Debug, Default, PartialEq, Eq)]
struct Outcome {
    /// No llega a nadie
    swallow: bool,
    /// Pulsar VK_NOTHING: el menú Inicio no se abrirá al soltar Win
    mask: bool,
    /// Es el soltar de una Win sin otra tecla que Windows viera: se cambia por VK_NOTHING y un
    /// soltar simulado (va con `swallow`)
    release: bool,
    event: Option<Event>,
}

/// Qué app pide la tecla `vk` (desde 0), si es nuestra: 1 a 9 con Win, sola o con Mayús
fn number(vk: u32, m: Mods) -> Option<usize> {
    let digit = vk.checked_sub(u32::from(b'1')).filter(|d| *d < 9)?;
    (m.win && !m.other).then_some(digit as usize)
}

/// Lo que el gancho sabe de la tecla Windows. Solo ve teclas de verdad (lo simulado no pasa por aquí)
#[derive(Debug, Default)]
struct Tracker {
    /// La Win que está abajo (VK_LWIN o VK_RWIN); 0 si ninguna
    win: u32,
    /// Cuándo se supo de ella por última vez (milisegundos del sistema)
    win_at: u32,
    /// Con Win abajo se pulsó otra tecla: al soltarla no es «Win sola»
    used: bool,
    /// Y esa otra tecla le llegó a Windows (no era de las que coge el gancho): ya no abrirá el menú
    /// Inicio al soltar Win
    passed: bool,
    /// Tecla cogida y aún pulsada: sus repeticiones y su soltar tampoco llegan a nadie
    held: u32,
    /// Cuándo llegó la última tecla
    last: u32,
}

impl Tracker {
    fn key(&mut self, vk: u32, up: bool, time: u32, mods: Mods, on: Features) -> Outcome {
        let mut out = Outcome::default();
        self.last = time;

        if vk == LWIN || vk == RWIN {
            if !up {
                let stale = self.win != 0 && time.wrapping_sub(self.win_at) > STALE_MS;
                if self.win == 0 || stale {
                    self.win = vk;
                    self.used = false;
                    self.passed = false;
                    out.mask = on.search;
                } else if self.win != vk {
                    // Las dos Win a la vez: la otra le llega a Windows
                    self.used = true;
                    self.passed = true;
                }
                self.win_at = time;
            } else if self.win == vk {
                if on.search {
                    if !self.used {
                        out.event = Some(Event::Search);
                    }
                    // Lo último que vio Windows puede ser esta Win (si se mantuvo, se repitió
                    // después de VK_NOTHING): soltarla tal cual abriría el menú Inicio
                    if !self.passed {
                        out.swallow = true;
                        out.release = true;
                    }
                }
                self.win = 0;
            }
            return out;
        }

        if self.held == vk {
            if up {
                self.held = 0;
            }
            out.swallow = true;
            return out;
        }
        if up {
            return out;
        }
        if self.win != 0 {
            self.used = true;
            self.win_at = time;
        }

        // Las combinaciones miran el estado real del teclado, no lo apuntado: si un soltar de Win se
        // perdió, escribir una «s» no puede abrir el buscador
        if on.numbers {
            if let Some(n) = number(vk, mods) {
                self.held = vk;
                return Outcome { swallow: true, mask: true, event: Some(Event::Number(n, mods.shift)), ..Outcome::default() };
            }
        }
        if on.search && SEARCH_KEYS.contains(&vk) && mods.win && !mods.shift && !mods.other {
            self.held = vk;
            return Outcome { swallow: true, mask: true, event: Some(Event::Search), ..Outcome::default() };
        }
        if on.lock && vk == LOCK_KEY && mods.win && !mods.shift && !mods.other {
            self.held = vk;
            return Outcome { swallow: true, mask: true, event: Some(Event::Lock), ..Outcome::default() };
        }
        if self.win != 0 {
            self.passed = true;
        }
        out
    }

    /// Nada pulsado y un rato sin teclas: se puede cambiar el gancho sin pillar nada a medias
    fn quiet(&self, now: u32) -> bool {
        self.win == 0 && self.held == 0 && now.wrapping_sub(self.last) > QUIET_MS
    }
}

fn down(vk: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(i32::from(vk.0)) < 0 }
}

fn mods() -> Mods {
    Mods { win: down(VK_LWIN) || down(VK_RWIN), shift: down(VK_SHIFT), other: down(VK_CONTROL) || down(VK_MENU) }
}

fn key_input(vk: VIRTUAL_KEY, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
}

fn press_nothing() {
    let keys = [key_input(VK_NOTHING, 0, KEYBD_EVENT_FLAGS(0)), key_input(VK_NOTHING, 0, KEYEVENTF_KEYUP)];
    unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
}

/// En lugar del soltar de Win que llegó (y que Windows no verá): VK_NOTHING y el mismo soltar,
/// simulado. Las tres de una vez, para que nada se cuele en medio. false si Windows no las aceptó:
/// entonces el soltar de verdad tiene que pasar, o Win se quedaría pulsada
fn release_masked(k: &KBDLLHOOKSTRUCT) -> bool {
    let mut flags = KEYEVENTF_KEYUP;
    if k.flags.0 & LLKHF_EXTENDED.0 != 0 {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    let keys = [
        key_input(VK_NOTHING, 0, KEYBD_EVENT_FLAGS(0)),
        key_input(VK_NOTHING, 0, KEYEVENTF_KEYUP),
        key_input(VIRTUAL_KEY(k.vkCode as u16), k.scanCode as u16, flags),
    ];
    let sent = unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
    sent == keys.len() as u32
}

static NUMBERS: AtomicBool = AtomicBool::new(false);
static SEARCH: AtomicBool = AtomicBool::new(false);
static LOCK: AtomicBool = AtomicBool::new(false);
/// Adónde apunta el gancho lo que pasa
static EVENTS: Mutex<Option<Sender<Event>>> = Mutex::new(None);

thread_local! {
    // El gancho siempre corre en su hilo (uno nuevo cada vez que se pone): empieza de cero, y al
    // renovarlo (REFRESH_MS) sigue donde estaba
    static TRACKER: RefCell<Tracker> = RefCell::new(Tracker::default());
}

/// Pasa por aquí cada tecla del sistema
unsafe extern "system" fn hook_proc(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // Con HC_ACTION, lParam apunta a la tecla (KBDLLHOOKSTRUCT)
        let k = unsafe { &*(lp.0 as *const KBDLLHOOKSTRUCT) };
        if k.flags.0 & LLKHF_INJECTED.0 == 0 {
            let on = Features { numbers: NUMBERS.load(Ordering::Relaxed), search: SEARCH.load(Ordering::Relaxed), lock: LOCK.load(Ordering::Relaxed) };
            let up = k.flags.0 & LLKHF_UP.0 != 0;
            let mut out = TRACKER.with_borrow_mut(|t| t.key(k.vkCode, up, k.time, mods(), on));
            // Fuera del préstamo: SendInput podría volver a llamar al gancho. Antes de avisar: lo
            // que simule quien atienda el aviso (el foco) tiene que ir detrás
            if out.mask {
                press_nothing();
            }
            if out.release && !release_masked(k) {
                out.swallow = false;
            }
            if let Some(event) = out.event {
                // Sin esperar nunca: el gancho tiene que volver enseguida
                if let Ok(events) = EVENTS.try_lock() {
                    if let Some(tx) = events.as_ref() {
                        let _ = tx.send(event);
                    }
                }
            }
            if out.swallow {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

fn install() -> windows::core::Result<HHOOK> {
    unsafe { GetModuleHandleW(None).and_then(|m| SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), Some(m.into()), 0)) }
}

/// El hilo del gancho: lo pone, avisa con su id (para poder pararlo) y atiende mensajes
fn run(ready: &Sender<Result<u32, String>>) {
    let mut msg = MSG::default();
    let id = unsafe {
        // Que el hilo tenga cola de mensajes antes de que nadie le escriba
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        // Que conteste enseguida aunque el equipo vaya cargado (ver REFRESH_MS)
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
        GetCurrentThreadId()
    };
    let mut hook = match install() {
        Ok(h) => h,
        Err(err) => {
            let _ = ready.send(Err(format!("{err}")));
            return;
        }
    };
    let _ = ready.send(Ok(id));
    // Sin ventana: WM_TIMER llega a la cola de este hilo
    let timer = unsafe { SetTimer(None, 0, REFRESH_MS, None) };
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
        // Las teclas solo llegan a hook_proc mientras este hilo atiende mensajes: aquí no hay
        // ninguna a medias. msg.time y la hora de las teclas son el mismo reloj
        if msg.message == WM_TIMER && TRACKER.with_borrow(|t| t.quiet(msg.time)) {
            match install() {
                Ok(fresh) => unsafe {
                    let _ = UnhookWindowsHookEx(hook); // falla si Windows ya lo había quitado
                    hook = fresh;
                },
                Err(err) => eprintln!("[win-keys] no se pudo renovar el gancho: {err}"),
            }
        }
    }
    unsafe {
        if timer != 0 {
            let _ = KillTimer(None, timer);
        }
        let _ = UnhookWindowsHookEx(hook);
    }
}

type OnNumber = Arc<dyn Fn(usize, bool) + Send + Sync>;
type OnSearch = Arc<dyn Fn() + Send + Sync>;

struct Running {
    thread_id: u32,
    hook: JoinHandle<()>,
}

struct Hook {
    running: Option<Running>,
    on_number: Option<OnNumber>,
    on_search: Option<OnSearch>,
    on_lock: Option<OnSearch>,
}

static HOOK: Mutex<Hook> = Mutex::new(Hook { running: None, on_number: None, on_search: None, on_lock: None });

/// Pone el gancho si algo lo necesita y lo quita si ya nada
fn sync(hook: &mut Hook) {
    let want = hook.on_number.is_some() || hook.on_search.is_some() || hook.on_lock.is_some();
    NUMBERS.store(hook.on_number.is_some(), Ordering::Relaxed);
    SEARCH.store(hook.on_search.is_some(), Ordering::Relaxed);
    LOCK.store(hook.on_lock.is_some(), Ordering::Relaxed);
    match (want, hook.running.is_some()) {
        (true, false) => hook.running = start(),
        (false, true) => {
            if let Some(r) = hook.running.take() {
                *EVENTS.lock().unwrap() = None; // el hilo que avisa termina con esto
                unsafe {
                    let _ = PostThreadMessageW(r.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
                }
                let _ = r.hook.join();
                println!("[win-keys] la tecla Windows vuelve a ser de Windows");
            }
        }
        _ => {}
    }
}

fn start() -> Option<Running> {
    let (tx, rx) = mpsc::channel::<Event>();
    *EVENTS.lock().unwrap() = Some(tx);
    thread::spawn(move || {
        for event in rx {
            // Se copia lo que toca y se suelta el candado antes de avisar
            let (on_number, on_search, on_lock) = {
                let hook = HOOK.lock().unwrap();
                (hook.on_number.clone(), hook.on_search.clone(), hook.on_lock.clone())
            };
            match event {
                Event::Number(n, shift) => {
                    if let Some(f) = on_number {
                        f(n, shift);
                    }
                }
                Event::Search => {
                    if let Some(f) = on_search {
                        f();
                    }
                }
                Event::Lock => {
                    if let Some(f) = on_lock {
                        f();
                    }
                }
            }
        }
    });

    let (ready_tx, ready_rx) = mpsc::channel();
    let hook = thread::Builder::new().name("win-keys".into()).spawn(move || run(&ready_tx)).ok()?;
    match ready_rx.recv() {
        Ok(Ok(thread_id)) => {
            println!("[win-keys] gancho de la tecla Windows puesto");
            Some(Running { thread_id, hook })
        }
        other => {
            eprintln!("[win-keys] no se pudo poner el gancho de teclado: {other:?}");
            *EVENTS.lock().unwrap() = None;
            None
        }
    }
}

/// Win+1…9 para la barra de tareas propia
pub struct WinNumbers {
    on_press: OnNumber,
}

impl WinNumbers {
    /// `on_press(posición desde 0, con Mayús)`, desde otro hilo
    pub fn new(on_press: impl Fn(usize, bool) + Send + Sync + 'static) -> Self {
        Self { on_press: Arc::new(on_press) }
    }

    /// Las coge o se las deja a Windows
    pub fn set_active(&self, on: bool) {
        let mut hook = HOOK.lock().unwrap();
        if on == hook.on_number.is_some() {
            return;
        }
        hook.on_number = on.then(|| Arc::clone(&self.on_press));
        println!("[win-keys] Win+1…9 {}", if on { "abren las apps de la barra" } else { "vuelven a Windows" });
        sync(&mut hook);
    }
}

/// Win sola, Win+S y Win+Q abren el buscador del dock (`on_search`, desde otro hilo); con None
/// vuelven a abrir el menú Inicio y la búsqueda de Windows
pub fn set_search(on_search: Option<OnSearch>) {
    let mut hook = HOOK.lock().unwrap();
    if on_search.is_some() == hook.on_search.is_some() {
        hook.on_search = on_search;
        return;
    }
    println!("[win-keys] la tecla Windows {}", if on_search.is_some() { "abre el buscador del dock" } else { "vuelve a abrir el menú Inicio" });
    hook.on_search = on_search;
    sync(&mut hook);
}

/// Win+L abre el salvapantallas (`on_lock`, desde otro hilo) en vez de bloquear; con None vuelve a
/// ser de Windows. Solo sirve con el bloqueo de Windows desactivado (screensaver.rs)
pub fn set_lock(on_lock: Option<OnSearch>) {
    let mut hook = HOOK.lock().unwrap();
    if on_lock.is_some() == hook.on_lock.is_some() {
        hook.on_lock = on_lock;
        return;
    }
    println!("[win-keys] Win+L {}", if on_lock.is_some() { "abre el salvapantallas" } else { "vuelve a ser de Windows" });
    hook.on_lock = on_lock;
    sync(&mut hook);
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIN: Mods = Mods { win: true, shift: false, other: false };
    const BOTH: Features = Features { numbers: true, search: true, lock: false };
    const S: u32 = b'S' as u32;
    const E: u32 = b'E' as u32;

    #[test]
    fn only_win_and_a_digit() {
        assert_eq!(number(u32::from(b'1'), WIN), Some(0));
        assert_eq!(number(u32::from(b'9'), WIN), Some(8));
        assert_eq!(number(u32::from(b'3'), Mods { shift: true, ..WIN }), Some(2));
        // Escribir un número, Win+0, Win+D y Win+Alt+1 no son nuestros
        assert_eq!(number(u32::from(b'1'), Mods::default()), None);
        assert_eq!(number(u32::from(b'0'), WIN), None);
        assert_eq!(number(u32::from(b'D'), WIN), None);
        assert_eq!(number(u32::from(b'1'), Mods { other: true, ..WIN }), None);
    }

    /// Pulsa y suelta una secuencia; devuelve los avisos
    fn events(t: &mut Tracker, on: Features, keys: &[(u32, bool, Mods)]) -> Vec<Event> {
        let mut at = 1_000;
        keys.iter()
            .filter_map(|&(vk, up, m)| {
                at += 80;
                t.key(vk, up, at, m, on).event
            })
            .collect()
    }

    #[test]
    fn win_alone_opens_the_search() {
        let mut t = Tracker::default();
        // Al bajar Win se tapa el menú Inicio; al soltarla, el buscador. Su soltar no llega tal cual
        let down = t.key(LWIN, false, 10, Mods::default(), BOTH);
        assert_eq!(down, Outcome { mask: true, ..Outcome::default() });
        let up = t.key(LWIN, true, 90, WIN, BOTH);
        assert_eq!(up, Outcome { swallow: true, release: true, event: Some(Event::Search), ..Outcome::default() });
        // Mantenerla (repeticiones) sigue siendo Win sola
        let held: Vec<_> = [(RWIN, false), (RWIN, false), (RWIN, false), (RWIN, true)].map(|(vk, up)| (vk, up, WIN)).to_vec();
        assert_eq!(events(&mut Tracker::default(), BOTH, &held), [Event::Search]);
    }

    #[test]
    fn a_held_win_never_reaches_windows_alone() {
        // Mantenida, Windows la repite después de VK_NOTHING: lo último que vio vuelve a ser Win y,
        // soltada tal cual, abriría el menú Inicio. Se suelta tapada
        let mut t = Tracker::default();
        assert!(t.key(LWIN, false, 10, Mods::default(), BOTH).mask);
        for at in [600, 630, 660, 690] {
            assert_eq!(t.key(LWIN, false, at, WIN, BOTH), Outcome::default());
        }
        let up = t.key(LWIN, true, 700, WIN, BOTH);
        assert!(up.swallow && up.release);
        assert_eq!(up.event, Some(Event::Search));
    }

    #[test]
    fn other_win_combos_stay_with_windows() {
        let mut t = Tracker::default();
        // Win+E: la E llega a Windows y al soltar Win no se abre nada
        assert_eq!(events(&mut t, BOTH, &[(LWIN, false, WIN), (E, false, WIN), (E, true, WIN), (LWIN, true, WIN)]), []);
        assert_eq!(t.key(E, false, 5_000, WIN, BOTH), Outcome::default());
        // Windows ya vio otra tecla: el soltar de Win le llega tal cual
        let mut t = Tracker::default();
        t.key(LWIN, false, 10, Mods::default(), BOTH);
        t.key(E, false, 50, WIN, BOTH);
        t.key(E, true, 80, WIN, BOTH);
        assert_eq!(t.key(LWIN, true, 120, WIN, BOTH), Outcome::default());
        // Win+Mayús+S (recortes) tampoco es nuestra
        let shift = Mods { shift: true, ..WIN };
        let mut t = Tracker::default();
        assert_eq!(events(&mut t, BOTH, &[(LWIN, false, WIN), (0xA0, false, WIN), (S, false, shift), (S, true, shift)]), []);
        assert_eq!(t.key(LWIN, true, 2_000, WIN, BOTH), Outcome::default());
    }

    #[test]
    fn win_s_opens_the_search_and_swallows_the_s() {
        let mut t = Tracker::default();
        t.key(LWIN, false, 10, Mods::default(), BOTH);
        assert_eq!(t.key(S, false, 50, WIN, BOTH), Outcome { swallow: true, mask: true, event: Some(Event::Search), ..Outcome::default() });
        // Su repetición y su soltar tampoco llegan; al soltar Win no se vuelve a abrir, y como
        // Windows no vio la S, ese soltar también va tapado
        assert!(t.key(S, false, 80, WIN, BOTH).swallow);
        assert!(t.key(S, true, 120, WIN, BOTH).swallow);
        assert_eq!(t.key(LWIN, true, 150, WIN, BOTH), Outcome { swallow: true, release: true, ..Outcome::default() });
        // Escribir una «s» después es solo una «s»
        assert_eq!(t.key(S, false, 400, Mods::default(), BOTH), Outcome::default());
    }

    #[test]
    fn the_hook_is_renewed_only_when_quiet() {
        let mut t = Tracker::default();
        assert!(t.quiet(5_000));
        t.key(LWIN, false, 10_000, Mods::default(), BOTH);
        assert!(!t.quiet(60_000), "con Win abajo");
        t.key(LWIN, true, 10_100, WIN, BOTH);
        assert!(!t.quiet(11_000), "justo después de una tecla");
        assert!(t.quiet(12_200));
        // Una tecla cogida que sigue pulsada (la S de Win+S, ya suelta Win)
        t.key(LWIN, false, 20_000, Mods::default(), BOTH);
        t.key(S, false, 20_050, WIN, BOTH);
        t.key(LWIN, true, 20_100, WIN, BOTH);
        assert!(!t.quiet(30_000));
        t.key(S, true, 30_050, Mods::default(), BOTH);
        assert!(t.quiet(33_000));
    }

    #[test]
    fn numbers_and_search_share_the_hook() {
        let mut t = Tracker::default();
        let keys = [(LWIN, false, WIN), (u32::from(b'2'), false, WIN), (u32::from(b'2'), true, WIN), (LWIN, true, WIN)];
        assert_eq!(events(&mut t, BOTH, &keys), [Event::Number(1, false)]);
        // Solo los números: Win sola es del menú Inicio y no se tapa
        let only = Features { numbers: true, search: false, lock: false };
        let mut t = Tracker::default();
        assert_eq!(t.key(LWIN, false, 10, Mods::default(), only), Outcome::default());
        assert_eq!(t.key(LWIN, true, 90, WIN, only), Outcome::default());
        assert_eq!(t.key(S, false, 120, WIN, only), Outcome::default());
    }

    #[test]
    fn a_lost_release_does_not_stick() {
        let mut t = Tracker::default();
        // Win+L: el equipo se bloquea y el soltar de Win nunca llega
        t.key(LWIN, false, 1_000, Mods::default(), BOTH);
        t.key(u32::from(b'L'), false, 1_050, WIN, BOTH);
        // Mucho después: una pulsación nueva, que sí es Win sola
        assert!(t.key(LWIN, false, 60_000, Mods::default(), BOTH).mask);
        assert_eq!(t.key(LWIN, true, 60_090, WIN, BOTH).event, Some(Event::Search));
        // Un soltar que llega sin su pulsación no hace nada
        assert_eq!(Tracker::default().key(LWIN, true, 10, Mods::default(), BOTH), Outcome::default());
    }

    #[test]
    fn win_l_opens_the_screensaver_only_when_asked() {
        let lock = Features { lock: true, ..BOTH };
        let keys = [(LWIN, false, WIN), (LOCK_KEY, false, WIN), (LOCK_KEY, true, WIN), (LWIN, true, WIN)];
        assert_eq!(events(&mut Tracker::default(), lock, &keys), [Event::Lock]);
        // La L no le llega a nadie (ni su soltar)
        let mut t = Tracker::default();
        t.key(LWIN, false, 10, Mods::default(), lock);
        assert!(t.key(LOCK_KEY, false, 20, WIN, lock).swallow);
        assert!(t.key(LOCK_KEY, true, 30, WIN, lock).swallow);
        // Sin elegirlo, Win+L sigue siendo de Windows; y la L sola, una letra
        assert_eq!(events(&mut Tracker::default(), BOTH, &keys), []);
        assert_eq!(Tracker::default().key(LOCK_KEY, false, 10, Mods::default(), lock), Outcome::default());
        assert_eq!(Tracker::default().key(LOCK_KEY, false, 10, Mods { other: true, ..WIN }, lock), Outcome::default());
    }
}
