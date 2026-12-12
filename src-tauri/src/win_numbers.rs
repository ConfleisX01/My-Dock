//! Win+1…Win+9 para las apps de la barra de tareas propia, en su orden (con Mayús, una ventana
//! nueva). La barra de Windows se queda esas teclas aunque esté oculta y cuenta por su propio
//! orden, así que un gancho de teclado de bajo nivel, en su propio hilo, las coge antes. Las
//! demás teclas pasan sin más; solo está puesto mientras la barra está activada.
//!
//! El gancho no hace nada lento: apunta la pulsación en un canal y otro hilo avisa a la UI.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL,
    VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, LLKHF_INJECTED, LLKHF_UP, MSG, PM_NOREMOVE, PeekMessageW, PostThreadMessageW,
    SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_QUIT,
};

/// Una tecla sin significado para Windows: pulsada con Win abajo, evita que al soltar Win se
/// abra el menú Inicio (el número no llega a ninguna parte)
const VK_NOTHING: VIRTUAL_KEY = VIRTUAL_KEY(0xE8);

/// El número cogido y aún pulsado: sus repeticiones no hacen nada
static HELD: AtomicU32 = AtomicU32::new(0);
/// Adónde apunta el gancho las pulsaciones: (posición desde 0, con Mayús)
static PRESSES: Mutex<Option<Sender<(usize, bool)>>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Mods {
    win: bool,
    shift: bool,
    /// Ctrl o Alt: esas combinaciones son de Windows
    other: bool,
}

/// Qué app pide la tecla `vk` (desde 0), si es nuestra: 1 a 9 con Win, sola o con Mayús
fn number(vk: u32, m: Mods) -> Option<usize> {
    let digit = vk.checked_sub(u32::from(b'1')).filter(|d| *d < 9)?;
    (m.win && !m.other).then_some(digit as usize)
}

fn down(vk: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(i32::from(vk.0)) < 0 }
}

fn mods() -> Mods {
    Mods { win: down(VK_LWIN) || down(VK_RWIN), shift: down(VK_SHIFT), other: down(VK_CONTROL) || down(VK_MENU) }
}

fn press_nothing() {
    let key = |flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VK_NOTHING, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    };
    unsafe { SendInput(&[key(KEYBD_EVENT_FLAGS(0)), key(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32) };
}

/// Pasa por aquí cada tecla del sistema: solo mira de cerca los números
unsafe extern "system" fn hook_proc(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // Con HC_ACTION, lParam apunta a la tecla (KBDLLHOOKSTRUCT)
        let k = unsafe { &*(lp.0 as *const KBDLLHOOKSTRUCT) };
        let digit = (u32::from(b'1')..=u32::from(b'9')).contains(&k.vkCode) && k.flags.0 & LLKHF_INJECTED.0 == 0;
        if digit {
            let held = HELD.load(Ordering::Relaxed) == k.vkCode;
            if k.flags.0 & LLKHF_UP.0 != 0 {
                if held {
                    // Su pulsación no llegó a ningún sitio; esto tampoco
                    HELD.store(0, Ordering::Relaxed);
                    return LRESULT(1);
                }
            } else if held {
                return LRESULT(1);
            } else {
                let m = mods();
                if let Some(n) = number(k.vkCode, m) {
                    HELD.store(k.vkCode, Ordering::Relaxed);
                    press_nothing();
                    // Sin esperar nunca: el gancho tiene que volver enseguida
                    if let Ok(presses) = PRESSES.try_lock() {
                        if let Some(tx) = presses.as_ref() {
                            let _ = tx.send((n, m.shift));
                        }
                    }
                    return LRESULT(1);
                }
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

/// El hilo del gancho: lo pone, avisa con su id (para poder pararlo) y atiende mensajes
fn run(ready: &Sender<Result<u32, String>>) {
    let mut msg = MSG::default();
    let id = unsafe {
        // Que el hilo tenga cola de mensajes antes de que nadie le escriba
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        GetCurrentThreadId()
    };
    let hook = unsafe { GetModuleHandleW(None).and_then(|m| SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), Some(m.into()), 0)) };
    let hook = match hook {
        Ok(h) => h,
        Err(err) => {
            let _ = ready.send(Err(format!("{err}")));
            return;
        }
    };
    let _ = ready.send(Ok(id));
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {}
    unsafe {
        let _ = UnhookWindowsHookEx(hook);
    }
}

struct Running {
    thread_id: u32,
    hook: JoinHandle<()>,
}

pub struct WinNumbers {
    running: Mutex<Option<Running>>,
    on_press: Arc<dyn Fn(usize, bool) + Send + Sync>,
}

impl WinNumbers {
    /// `on_press(posición desde 0, con Mayús)`, desde otro hilo
    pub fn new(on_press: impl Fn(usize, bool) + Send + Sync + 'static) -> Self {
        Self { running: Mutex::new(None), on_press: Arc::new(on_press) }
    }

    /// Pone o quita el gancho
    pub fn set_active(&self, on: bool) {
        let mut running = self.running.lock().unwrap();
        match (on, running.is_some()) {
            (true, false) => *running = self.start(),
            (false, true) => {
                if let Some(r) = running.take() {
                    *PRESSES.lock().unwrap() = None; // el hilo que avisa termina con esto
                    unsafe {
                        let _ = PostThreadMessageW(r.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
                    }
                    let _ = r.hook.join();
                    HELD.store(0, Ordering::Relaxed);
                    println!("[win-numbers] Win+1…9 vuelven a Windows");
                }
            }
            _ => {}
        }
    }

    fn start(&self) -> Option<Running> {
        let (tx, rx) = mpsc::channel::<(usize, bool)>();
        *PRESSES.lock().unwrap() = Some(tx);
        let on_press = Arc::clone(&self.on_press);
        thread::spawn(move || {
            for (n, shift) in rx {
                on_press(n, shift);
            }
        });

        let (ready_tx, ready_rx) = mpsc::channel();
        let hook = thread::Builder::new().name("win-numbers".into()).spawn(move || run(&ready_tx)).ok()?;
        match ready_rx.recv() {
            Ok(Ok(thread_id)) => {
                println!("[win-numbers] Win+1…9 abren las apps de la barra");
                Some(Running { thread_id, hook })
            }
            other => {
                eprintln!("[win-numbers] no se pudo poner el gancho de teclado: {other:?}");
                *PRESSES.lock().unwrap() = None;
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_win_and_a_digit() {
        let win = Mods { win: true, ..Mods::default() };
        assert_eq!(number(u32::from(b'1'), win), Some(0));
        assert_eq!(number(u32::from(b'9'), win), Some(8));
        assert_eq!(number(u32::from(b'3'), Mods { shift: true, ..win }), Some(2));
        // Escribir un número, Win+0, Win+D y Win+Alt+1 no son nuestros
        assert_eq!(number(u32::from(b'1'), Mods::default()), None);
        assert_eq!(number(u32::from(b'0'), win), None);
        assert_eq!(number(u32::from(b'D'), win), None);
        assert_eq!(number(u32::from(b'1'), Mods { other: true, ..win }), None);
    }
}
