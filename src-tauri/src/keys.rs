//! Teclas simuladas para los botones del teléfono (deck.rs), con SendInput: llegan a la ventana
//! activa como si salieran del teclado.
//!
//! - Combinaciones como "Ctrl+Shift+F13": se aprietan los modificadores, luego la tecla, se
//!   mantiene un momento (HOLD) y se sueltan en orden inverso. OBS y muchos juegos miran el estado
//!   del teclado cada pocos milisegundos: una pulsación instantánea no la verían.
//! - Texto: cada carácter como Unicode (KEYEVENTF_UNICODE), sin pasar por el portapapeles. Los
//!   saltos de línea van como Mayús+Enter (nueva línea en Discord y en la mayoría de chats) y, si
//!   se pide, un Enter al final (enviar).
//!
//! Windows no deja que lleguen a la ventana de una app abierta como administrador si el dock no lo
//! está (UIPI), ni a nada con la PC bloqueada.

use std::thread::sleep;
use std::time::Duration;

/// Cuánto se mantiene apretada la tecla de una combinación
const HOLD: Duration = Duration::from_millis(60);
/// Entre los modificadores y la tecla (algunas apps miran primero si Ctrl ya está abajo)
const GAP: Duration = Duration::from_millis(15);
/// El texto se escribe a trozos, con una pausa entre ellos para que la app no pierda caracteres
const CHUNK: usize = 32;
const CHUNK_PAUSE: Duration = Duration::from_millis(8);

/// Una tecla: su código virtual y si es "extendida" (flechas, Supr, Inicio... y las multimedia)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Key {
    pub vk: u16,
    pub extended: bool,
}

/// Modificadores ya en orden, y la tecla
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Combo {
    mods: Vec<Key>,
    key: Key,
    /// "Ctrl+Shift+F13"
    text: String,
}

impl Combo {
    pub fn text(&self) -> &str {
        &self.text
    }
}

/// Nombre canónico, cómo se escribe también y tecla. Los modificadores van en este orden
const MODIFIERS: [(&str, &[&str], u16, bool); 4] = [
    ("Ctrl", &["ctrl", "control", "commandorcontrol"], 0xA2, false),
    ("Alt", &["alt"], 0xA4, false),
    ("Shift", &["shift", "mayús", "mayus"], 0xA0, false),
    ("Win", &["win", "super", "meta"], 0x5B, true),
];

const NAMED: [(&str, &[&str], u16, bool); 29] = [
    ("Space", &["space", "espacio"], 0x20, false),
    ("Enter", &["enter", "intro", "return"], 0x0D, false),
    ("Tab", &["tab"], 0x09, false),
    ("Escape", &["escape", "esc"], 0x1B, false),
    ("Backspace", &["backspace", "retroceso"], 0x08, false),
    ("Delete", &["delete", "del", "supr"], 0x2E, true),
    ("Insert", &["insert", "ins"], 0x2D, true),
    ("Home", &["home", "inicio"], 0x24, true),
    ("End", &["end", "fin"], 0x23, true),
    ("PageUp", &["pageup", "repág", "repag"], 0x21, true),
    ("PageDown", &["pagedown", "avpág", "avpag"], 0x22, true),
    ("Up", &["up", "arrowup", "↑"], 0x26, true),
    ("Down", &["down", "arrowdown", "↓"], 0x28, true),
    ("Left", &["left", "arrowleft", "←"], 0x25, true),
    ("Right", &["right", "arrowright", "→"], 0x27, true),
    ("PrintScreen", &["printscreen", "prtsc", "imppnt"], 0x2C, true),
    ("Pause", &["pause", "pausa"], 0x13, false),
    ("NumAdd", &["numadd"], 0x6B, false),
    ("NumSubtract", &["numsubtract"], 0x6D, false),
    ("NumMultiply", &["nummultiply"], 0x6A, false),
    ("NumDivide", &["numdivide"], 0x6F, true),
    ("NumDecimal", &["numdecimal"], 0x6E, false),
    ("PlayPause", &["playpause", "mediaplaypause"], 0xB3, true),
    ("NextTrack", &["nexttrack", "medianexttrack"], 0xB0, true),
    ("PrevTrack", &["prevtrack", "mediaprevtrack", "mediaprevioustrack"], 0xB1, true),
    ("MediaStop", &["mediastop"], 0xB2, true),
    ("VolumeUp", &["volumeup", "audiovolumeup"], 0xAF, true),
    ("VolumeDown", &["volumedown", "audiovolumedown"], 0xAE, true),
    ("VolumeMute", &["volumemute", "audiovolumemute"], 0xAD, true),
];

/// Letras, números, F1–F24, Num0–Num9 y las de NAMED: (nombre canónico, tecla)
fn key_named(name: &str) -> Option<(String, Key)> {
    let lower = name.to_lowercase();
    let plain = |vk: u16| Key { vk, extended: false };
    let mut chars = lower.chars();
    if let (Some(c), None) = (chars.next(), chars.next()) {
        if c.is_ascii_alphabetic() {
            return Some((c.to_ascii_uppercase().to_string(), plain(c.to_ascii_uppercase() as u16)));
        }
        if c.is_ascii_digit() {
            return Some((c.to_string(), plain(c as u16)));
        }
    }
    let number = |prefix: &str| lower.strip_prefix(prefix).filter(|n| !n.starts_with('0') || n.len() == 1).and_then(|n| n.parse::<u16>().ok());
    if let Some(n) = number("f").filter(|n| (1..=24).contains(n)) {
        return Some((format!("F{n}"), plain(0x70 + n - 1)));
    }
    if let Some(n) = number("num").filter(|n| *n <= 9) {
        return Some((format!("Num{n}"), plain(0x60 + n)));
    }
    NAMED
        .iter()
        .find(|(_, aliases, _, _)| aliases.contains(&lower.as_str()))
        .map(|(canonical, _, vk, extended)| (canonical.to_string(), Key { vk: *vk, extended: *extended }))
}

/// "ctrl+mayús+f13" -> Combo de "Ctrl+Shift+F13". Hace falta exactamente una tecla que no sea un
/// modificador
pub fn parse(text: &str) -> Result<Combo, String> {
    let invalid = || format!("«{}» no es una combinación válida (p. ej. Ctrl+Shift+M o F13)", text.trim());
    let parts: Vec<&str> = text.split('+').map(str::trim).collect();
    if text.trim().is_empty() || parts.len() > 5 || parts.iter().any(|p| p.is_empty()) {
        return Err(invalid());
    }

    let mut mods = [false; 4];
    let mut key: Option<(String, Key)> = None;
    for part in parts {
        let lower = part.to_lowercase();
        if let Some(i) = MODIFIERS.iter().position(|(_, aliases, _, _)| aliases.contains(&lower.as_str())) {
            if mods[i] {
                return Err(invalid());
            }
            mods[i] = true;
        } else if key.is_none() {
            key = Some(key_named(part).ok_or_else(invalid)?);
        } else {
            return Err(invalid()); // dos teclas
        }
    }
    let (name, key) = key.ok_or_else(|| "Falta la tecla: solo hay modificadores".to_string())?;

    let mut names: Vec<&str> = Vec::new();
    let mut keys = Vec::new();
    for (i, (canonical, _, vk, extended)) in MODIFIERS.iter().enumerate() {
        if mods[i] {
            names.push(canonical);
            keys.push(Key { vk: *vk, extended: *extended });
        }
    }
    names.push(&name);
    Ok(Combo { text: names.join("+"), mods: keys, key })
}

mod send {
    use super::Key;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE,
        MAPVK_VK_TO_VSC_EX, MapVirtualKeyW, SendInput, VIRTUAL_KEY,
    };

    fn keyboard(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        }
    }

    /// Con el código de escaneo además del virtual: hay apps y juegos que solo miran uno de los dos
    pub fn key(key: Key, up: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(u32::from(key.vk), MAPVK_VK_TO_VSC_EX) };
        let mut flags = KEYBD_EVENT_FLAGS(0);
        // El prefijo E0/E1 del código de escaneo también marca una tecla extendida
        if key.extended || matches!(scan >> 8, 0xE0 | 0xE1) {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if up {
            flags |= KEYEVENTF_KEYUP;
        }
        keyboard(key.vk, (scan & 0xFF) as u16, flags)
    }

    pub fn unicode(unit: u16, up: bool) -> INPUT {
        let flags = if up { KEYEVENTF_UNICODE | KEYEVENTF_KEYUP } else { KEYEVENTF_UNICODE };
        keyboard(0, unit, flags)
    }

    pub fn send(inputs: &[INPUT]) -> Result<(), String> {
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err("Windows no dejó pulsar las teclas (¿la PC está bloqueada?)".into())
        }
    }
}

/// Aprieta la combinación en la ventana activa. Los modificadores se sueltan siempre, aunque
/// algo falle a medias: si no, Ctrl se quedaría "pegado"
pub fn press(combo: &Combo) -> Result<(), String> {
    let down: Vec<_> = combo.mods.iter().map(|&k| send::key(k, false)).collect();
    let up: Vec<_> = combo.mods.iter().rev().map(|&k| send::key(k, true)).collect();
    let mut result = send::send(&down);
    if result.is_ok() {
        sleep(GAP);
        result = send::send(&[send::key(combo.key, false)]);
        sleep(HOLD);
        let _ = send::send(&[send::key(combo.key, true)]);
        sleep(GAP);
    }
    let _ = send::send(&up);
    result
}

/// Escribe el texto en la ventana activa, como si se tecleara
pub fn type_text(text: &str, enter: bool) -> Result<(), String> {
    let shift = Key { vk: 0xA0, extended: false };
    let enter_key = Key { vk: 0x0D, extended: false };
    let tab = Key { vk: 0x09, extended: false };
    let tap = |inputs: &mut Vec<_>, key: Key| {
        inputs.push(send::key(key, false));
        inputs.push(send::key(key, true));
    };

    let chars: Vec<char> = text.chars().filter(|&c| c != '\r').collect();
    for chunk in chars.chunks(CHUNK) {
        let mut inputs = Vec::with_capacity(chunk.len() * 4);
        for &c in chunk {
            match c {
                '\n' => {
                    inputs.push(send::key(shift, false));
                    tap(&mut inputs, enter_key);
                    inputs.push(send::key(shift, true));
                }
                '\t' => tap(&mut inputs, tab),
                c => {
                    let mut units = [0u16; 2];
                    for &unit in c.encode_utf16(&mut units).iter() {
                        inputs.push(send::unicode(unit, false));
                        inputs.push(send::unicode(unit, true));
                    }
                }
            }
        }
        send::send(&inputs)?;
        sleep(CHUNK_PAUSE);
    }
    if enter {
        let mut inputs = Vec::new();
        tap(&mut inputs, enter_key);
        send::send(&inputs)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(raw: &str) -> String {
        parse(raw).map(|c| c.text).unwrap_or_else(|e| format!("error: {e}"))
    }

    #[test]
    fn combos() {
        assert_eq!(text("ctrl+shift+m"), "Ctrl+Shift+M");
        assert_eq!(text("Shift + Ctrl + m"), "Ctrl+Shift+M"); // los modificadores, en su orden
        assert_eq!(text("F13"), "F13");
        assert_eq!(text("win+shift+s"), "Shift+Win+S");
        assert_eq!(text("Mayús+Supr"), "Shift+Delete");
        assert_eq!(text("CommandOrControl+Alt+Space"), "Ctrl+Alt+Space");
        assert_eq!(text("ctrl+alt+shift+win+f24"), "Ctrl+Alt+Shift+Win+F24");
        assert_eq!(text("num7"), "Num7");
        assert_eq!(text("playpause"), "PlayPause");
        assert_eq!(text("0"), "0");
        assert_eq!(text("RePág"), "PageUp");

        for bad in ["", " ", "Ctrl+", "+A", "Ctrl+Alt", "Ctrl+A+B", "Ctrl+Ctrl+A", "F0", "F25", "F013", "Num10", "Hola", "Ctrl+Ñ", "a+b+c+d+e+f"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse("Ctrl+Shift").unwrap_err(), "Falta la tecla: solo hay modificadores");
    }

    #[test]
    fn keys() {
        let combo = parse("Ctrl+Win+Delete").unwrap();
        assert_eq!(combo.mods, [Key { vk: 0xA2, extended: false }, Key { vk: 0x5B, extended: true }]);
        assert_eq!(combo.key, Key { vk: 0x2E, extended: true });
        assert_eq!(parse("F13").unwrap().key.vk, 0x7C);
        assert_eq!(parse("F24").unwrap().key.vk, 0x87);
        assert_eq!(parse("q").unwrap().key.vk, b'Q' as u16);
        assert_eq!(parse("Num0").unwrap().key.vk, 0x60);
    }
}
