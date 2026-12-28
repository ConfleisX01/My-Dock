//! La cámara de la entrada: un XVR o NVR Dahua en la red de la casa (o cualquier equipo con su
//! API, /cgi-bin/snapshot.cgi). La tarjeta de un paquete que ya está cerca o en tu puerta
//! (src/alert/CameraView.tsx) pide fotos una tras otra mientras se ve (`camera_snapshot`): un XVR
//! prepara poco más de una por segundo (unos 0.75 s cada una, aunque se pidan dos a la vez), así
//! que se ve como un video a saltos. El video de verdad (RTSP en H.265) no lo puede reproducir la
//! vista web sin un programa aparte.
//!
//! Los datos se escriben en Configuración › Paquetes › Cámara de la entrada y se guardan en
//! camera.json, con la contraseña cifrada con DPAPI (solo tu usuario de Windows, en esta PC, la
//! puede leer); la UI nunca la recibe de vuelta. En desarrollo, si no hay nada guardado, se usan
//! los de .env.local (DAHUA_HOST, DAHUA_PORT, DAHUA_USER, DAHUA_PASSWORD, DAHUA_CHANNEL); la
//! versión instalada no lo lee.
//!
//! El acceso es digest (RFC 7616, MD5 o SHA-256) o básico. El XVR no acepta reusar un reto, así
//! que cada foto son dos peticiones: una sin credenciales, que trae el reto (no cuenta como un
//! intento fallido), y la de verdad. Si el usuario o la contraseña no sirven, no se vuelve a
//! intentar hasta que cambien: los Dahua bloquean la cuenta tras unos cuantos fallos.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use reqwest::StatusCode;
use reqwest::header::{AUTHORIZATION, WWW_AUTHENTICATE};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;
use tauri::ipc::Response;
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Cryptography::{
    BCRYPT_MD5_ALG_HANDLE, BCRYPT_SHA256_ALG_HANDLE, BCryptHash, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
};
use windows::core::w;

use crate::paths;

/// Lo más que se espera por una foto (el XVR tarda unos 0.75 s) y por conectar
const TIMEOUT: Duration = Duration::from_secs(6);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// Una respuesta más grande no es una foto de la cámara (la de un XVR pesa unos 10 KB)
const MAX_PHOTO: usize = 8 * 1024 * 1024;
const MAX_CHANNEL: u64 = 256;
const DEFAULT_PORT: u16 = 80;
/// Ata el cifrado también al dock: otra app de tu usuario tendría que saberlo para descifrarla
const ENTROPY: &[u8] = b"my-dock:camera";

#[derive(Clone, Debug, PartialEq, Eq)]
struct Config {
    host: String,
    port: u16,
    user: String,
    /// Vacía si no se pudo descifrar (camera.json vino de otra PC o de otro usuario)
    password: String,
    channel: u16,
}

impl Config {
    fn path(&self) -> String {
        format!("/cgi-bin/snapshot.cgi?channel={}", self.channel)
    }

    fn url(&self) -> String {
        format!("http://{}:{}{}", self.host, self.port, self.path())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Source {
    Saved,
    Env,
}

struct Inner {
    saved: Option<Config>,
    /// El usuario o la contraseña no sirvieron con estos datos: no se insiste hasta que cambien
    rejected: Option<Config>,
}

pub struct Camera {
    path: PathBuf,
    inner: Mutex<Inner>,
    client: Option<reqwest::Client>,
}

/// Lo que responde una foto que no salió: `code` es config, auth, network o photo
#[derive(Debug, Serialize)]
pub struct Fail {
    code: &'static str,
    message: String,
}

impl Fail {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }

    fn auth() -> Self {
        Self::new("auth", "La cámara no aceptó el usuario o la contraseña")
    }
}

fn network(err: &reqwest::Error) -> Fail {
    Fail::new(
        "network",
        if err.is_timeout() {
            "La cámara tardó demasiado en responder"
        } else if err.is_connect() {
            "No se pudo conectar con la cámara (¿la PC está en la misma red?)"
        } else {
            "No se pudo hablar con la cámara"
        },
    )
}

impl Camera {
    pub fn new(path: PathBuf) -> Self {
        let saved = load(&path);
        // Sin el proxy del sistema: la cámara está en la red de la casa
        let client = reqwest::Client::builder().connect_timeout(CONNECT_TIMEOUT).timeout(TIMEOUT).no_proxy().build().ok();
        Self { path, inner: Mutex::new(Inner { saved, rejected: None }), client }
    }

    fn current(inner: &Inner) -> Option<(Config, Source)> {
        match &inner.saved {
            Some(config) => Some((config.clone(), Source::Saved)),
            None => env_config().map(|config| (config, Source::Env)),
        }
    }

    /// Lo que ve la UI: todo menos la contraseña
    fn view(&self) -> Value {
        let inner = self.inner.lock().unwrap();
        let Some((config, source)) = Self::current(&inner) else {
            return json!({ "configured": false, "source": null, "host": "", "port": DEFAULT_PORT, "user": "", "channel": 1, "hasPassword": false, "rejected": false });
        };
        let source = match source {
            Source::Saved => "saved",
            Source::Env => "env",
        };
        json!({
            "configured": !config.password.is_empty(),
            "source": source,
            "host": config.host,
            "port": config.port,
            "user": config.user,
            "channel": config.channel,
            "hasPassword": !config.password.is_empty(),
            "rejected": inner.rejected.as_ref() == Some(&config),
        })
    }

    /// Sin contraseña nueva, se queda la guardada
    fn save(&self, input: &Value) -> Result<Value, String> {
        let keep = self.inner.lock().unwrap().saved.as_ref().map(|c| c.password.clone());
        let config = parse_input(input, keep.as_deref(), true)?;
        let blob = protect(config.password.as_bytes()).ok_or("No se pudo cifrar la contraseña")?;
        let file = json!({
            "host": config.host,
            "port": config.port,
            "user": config.user,
            "channel": config.channel,
            "password": BASE64.encode(blob),
        });
        let text = serde_json::to_string_pretty(&file).map_err(|err| err.to_string())?;
        paths::write_atomic(&self.path, &text).map_err(|err| format!("No se pudo guardar: {err}"))?;
        {
            let mut inner = self.inner.lock().unwrap();
            inner.saved = Some(config);
            inner.rejected = None;
        }
        Ok(self.view())
    }

    fn clear(&self) -> Value {
        if self.path.exists() {
            if let Err(err) = fs::remove_file(&self.path) {
                eprintln!("[cámara] no se pudo borrar camera.json: {err}");
            }
        }
        {
            let mut inner = self.inner.lock().unwrap();
            inner.saved = None;
            inner.rejected = None;
        }
        self.view()
    }

    async fn snapshot(&self) -> Result<Vec<u8>, Fail> {
        let config = {
            let inner = self.inner.lock().unwrap();
            let Some((config, _)) = Self::current(&inner) else {
                return Err(Fail::new("config", "Falta configurar la cámara"));
            };
            if config.password.is_empty() {
                return Err(Fail::new("config", "Falta la contraseña de la cámara"));
            }
            if inner.rejected.as_ref() == Some(&config) {
                return Err(Fail::auth());
            }
            config
        };
        let client = self.client.as_ref().ok_or_else(|| Fail::new("network", "No se pudo preparar la conexión"))?;
        let url = config.url();

        let first = client.get(&url).send().await.map_err(|err| network(&err))?;
        let mut response = if first.status() == StatusCode::UNAUTHORIZED {
            let challenge = pick_challenge(first.headers().get_all(WWW_AUTHENTICATE).iter().filter_map(|v| v.to_str().ok()));
            let _ = first.bytes().await; // así la conexión se reusa para la de verdad
            let challenge = challenge.ok_or_else(|| Fail::new("photo", "La cámara pide un acceso que el dock no conoce"))?;
            let header = challenge
                .authorization(&config.user, &config.password, "GET", &config.path(), &cnonce())
                .ok_or_else(|| Fail::new("photo", "No se pudo preparar el acceso"))?;
            let second = client.get(&url).header(AUTHORIZATION, header).send().await.map_err(|err| network(&err))?;
            if second.status() == StatusCode::UNAUTHORIZED {
                self.inner.lock().unwrap().rejected = Some(config);
                return Err(Fail::auth());
            }
            second
        } else {
            first
        };
        if !response.status().is_success() {
            return Err(Fail::new("photo", format!("La cámara respondió {}", response.status().as_u16())));
        }

        // Por trozos: si la dirección no es la de una cámara y manda algo enorme, se corta
        let mut body = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    body.extend_from_slice(&chunk);
                    if body.len() > MAX_PHOTO {
                        return Err(Fail::new("photo", "La cámara no mandó una foto"));
                    }
                }
                Ok(None) => break,
                Err(err) => return Err(network(&err)),
            }
        }
        if !body.starts_with(&[0xFF, 0xD8]) {
            return Err(Fail::new("photo", "La cámara no mandó una foto"));
        }
        Ok(body)
    }
}

// --- Los datos -----------------------------------------------------------------------------------

/// «http://192.168.1.108:8080/» -> ("192.168.1.108", Some(8080)). None si no es un nombre o una IPv4
fn parse_host(raw: &str) -> Option<(String, Option<u16>)> {
    let mut s = raw.trim();
    for prefix in ["http://", "https://"] {
        if s.get(..prefix.len()).is_some_and(|p| p.eq_ignore_ascii_case(prefix)) {
            s = &s[prefix.len()..];
        }
    }
    let s = s.split(['/', '?', '#']).next().unwrap_or("");
    let (host, port) = match s.rsplit_once(':') {
        Some((host, port)) => (host, Some(port.parse::<u16>().ok().filter(|p| *p > 0)?)),
        None => (s, None),
    };
    let valid = !host.is_empty()
        && host.len() <= 253
        && !host.starts_with(['.', '-'])
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    valid.then(|| (host.to_ascii_lowercase(), port))
}

/// El usuario va entre comillas en la cabecera: sin comillas, barras invertidas ni caracteres de control
fn valid_user(user: &str) -> bool {
    !user.is_empty() && user.chars().count() <= 64 && !user.chars().any(|c| c.is_control() || c == '"' || c == '\\')
}

/// Lo que manda la UI (o .env.local): { host, port, user, password, channel }. Sin contraseña se usa
/// `keep`; `require_password`: si tampoco hay, no vale
fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).and_then(Value::as_str).unwrap_or("")
}

fn parse_input(input: &Value, keep: Option<&str>, require_password: bool) -> Result<Config, String> {
    let (host, port_in_host) = parse_host(text(input, "host")).ok_or("La dirección no es válida (por ejemplo, 192.168.1.108)")?;
    let port = match input.get("port").filter(|p| !p.is_null()) {
        Some(port) => port.as_u64().and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0).ok_or("El puerto va de 1 a 65535")?,
        None => port_in_host.unwrap_or(DEFAULT_PORT),
    };
    let user = text(input, "user").trim().to_string();
    if user.is_empty() {
        return Err("Falta el usuario".into());
    }
    if !valid_user(&user) {
        return Err("El usuario no es válido".into());
    }
    let password = match input.get("password").and_then(Value::as_str) {
        Some(password) if !password.is_empty() => password.to_string(),
        _ => keep.unwrap_or("").to_string(),
    };
    if require_password && password.is_empty() {
        return Err("Falta la contraseña".into());
    }
    if password.chars().count() > 128 || password.chars().any(char::is_control) {
        return Err("La contraseña no es válida".into());
    }
    let channel = input
        .get("channel")
        .and_then(Value::as_u64)
        .filter(|c| (1..=MAX_CHANNEL).contains(c))
        .ok_or(format!("El canal va de 1 a {MAX_CHANNEL}"))? as u16;
    Ok(Config { host, port, user, password, channel })
}

/// camera.json; si la contraseña no se puede descifrar, los demás datos quedan y falta escribirla otra vez
fn load(path: &PathBuf) -> Option<Config> {
    let text = fs::read_to_string(path).ok()?;
    let file: Value = serde_json::from_str(&text).ok()?;
    let password = file
        .get("password")
        .and_then(Value::as_str)
        .and_then(|b64| BASE64.decode(b64).ok())
        .and_then(|blob| unprotect(&blob))
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_default();
    let input = json!({ "host": file["host"], "port": file["port"], "user": file["user"], "password": password, "channel": file["channel"] });
    match parse_input(&input, None, false) {
        Ok(config) => Some(config),
        Err(err) => {
            eprintln!("[cámara] camera.json no es válido: {err}");
            None
        }
    }
}

/// En desarrollo, .env.local de la carpeta del proyecto (la versión instalada no lo busca)
fn env_config() -> Option<Config> {
    #[cfg(debug_assertions)]
    {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(".env.local");
        if let Ok(text) = fs::read_to_string(path) {
            return from_env_text(&text);
        }
    }
    None
}

/// Las líneas DAHUA_*=valor de un .env
#[cfg_attr(not(debug_assertions), allow(dead_code))]
fn from_env_text(text: &str) -> Option<Config> {
    let mut values = std::collections::HashMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            let value = value.trim();
            let unquoted = value
                .strip_prefix('"')
                .and_then(|v| v.strip_suffix('"'))
                .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
                .unwrap_or(value);
            values.insert(key.trim().to_string(), unquoted.to_string());
        }
    }
    let get = |key: &str| values.get(key).cloned().unwrap_or_default();
    let number = |key: &str| get(key).parse::<u64>().ok();
    let input = json!({
        "host": get("DAHUA_HOST"),
        "port": number("DAHUA_PORT"),
        "user": get("DAHUA_USER"),
        "password": get("DAHUA_PASSWORD"),
        "channel": number("DAHUA_CHANNEL").unwrap_or(1),
    });
    parse_input(&input, None, true).ok()
}

// --- El acceso ------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
enum Challenge {
    Basic,
    Digest {
        realm: String,
        nonce: String,
        opaque: Option<String>,
        /// qop=auth (sin él, el digest viejo del RFC 2069)
        qop: bool,
        /// Como lo dijo el equipo, para repetirlo
        algorithm: Option<String>,
        sha256: bool,
        sess: bool,
    },
}

/// clave=valor, clave="valor, con comas y \"comillas\"", …
fn parse_params(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut chars = s.chars().peekable();
    loop {
        while chars.next_if(|c| c.is_whitespace() || *c == ',').is_some() {}
        let mut key = String::new();
        while let Some(c) = chars.next_if(|c| *c != '=' && *c != ',' && !c.is_whitespace()) {
            key.push(c);
        }
        if key.is_empty() {
            break;
        }
        while chars.next_if(|c| c.is_whitespace()).is_some() {}
        let mut value = String::new();
        if chars.next_if_eq(&'=').is_some() {
            while chars.next_if(|c| c.is_whitespace()).is_some() {}
            if chars.next_if_eq(&'"').is_some() {
                while let Some(c) = chars.next() {
                    match c {
                        '\\' => value.extend(chars.next()),
                        '"' => break,
                        _ => value.push(c),
                    }
                }
            } else {
                while let Some(c) = chars.next_if(|c| *c != ',') {
                    value.push(c);
                }
                value.truncate(value.trim_end().len());
            }
        }
        out.push((key.to_ascii_lowercase(), value));
    }
    out
}

/// El primer reto digest que se sabe contestar; si no hay, el básico
fn pick_challenge<'a>(headers: impl Iterator<Item = &'a str>) -> Option<Challenge> {
    let mut basic = false;
    for header in headers {
        let header = header.trim();
        let (scheme, rest) = header.split_once(' ').unwrap_or((header, ""));
        if scheme.eq_ignore_ascii_case("basic") {
            basic = true;
            continue;
        }
        if !scheme.eq_ignore_ascii_case("digest") {
            continue;
        }
        let params = parse_params(rest);
        let get = |key: &str| params.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone());
        let algorithm = get("algorithm");
        let (sha256, sess) = match algorithm.as_deref().map(str::to_ascii_uppercase).as_deref() {
            None | Some("MD5") => (false, false),
            Some("MD5-SESS") => (false, true),
            Some("SHA-256") => (true, false),
            Some("SHA-256-SESS") => (true, true),
            _ => continue,
        };
        let qop = match get("qop") {
            None => false,
            Some(qop) if qop.split(',').any(|q| q.trim().eq_ignore_ascii_case("auth")) => true,
            Some(_) => continue, // solo auth-int
        };
        let (Some(realm), Some(nonce)) = (get("realm"), get("nonce")) else { continue };
        return Some(Challenge::Digest { realm, nonce, opaque: get("opaque"), qop, algorithm, sha256, sess });
    }
    basic.then_some(Challenge::Basic)
}

fn quote(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

impl Challenge {
    /// La cabecera Authorization para esta petición
    fn authorization(&self, user: &str, password: &str, method: &str, uri: &str, cnonce: &str) -> Option<String> {
        let Challenge::Digest { realm, nonce, opaque, qop, algorithm, sha256, sess } = self else {
            return Some(format!("Basic {}", BASE64.encode(format!("{user}:{password}"))));
        };
        let h = |s: &str| hash_hex(*sha256, s.as_bytes());
        // Un reto por foto: siempre la primera vez que se usa
        const NC: &str = "00000001";
        let mut ha1 = h(&format!("{user}:{realm}:{password}"))?;
        if *sess {
            ha1 = h(&format!("{ha1}:{nonce}:{cnonce}"))?;
        }
        let ha2 = h(&format!("{method}:{uri}"))?;
        let response = if *qop { h(&format!("{ha1}:{nonce}:{NC}:{cnonce}:auth:{ha2}"))? } else { h(&format!("{ha1}:{nonce}:{ha2}"))? };
        let mut parts = vec![
            format!("username=\"{}\"", quote(user)),
            format!("realm=\"{}\"", quote(realm)),
            format!("nonce=\"{}\"", quote(nonce)),
            format!("uri=\"{}\"", quote(uri)),
        ];
        if let Some(algorithm) = algorithm {
            parts.push(format!("algorithm={algorithm}"));
        }
        parts.push(format!("response=\"{response}\""));
        if *qop {
            parts.push("qop=auth".into());
            parts.push(format!("nc={NC}"));
            parts.push(format!("cnonce=\"{cnonce}\""));
        }
        if let Some(opaque) = opaque {
            parts.push(format!("opaque=\"{}\"", quote(opaque)));
        }
        Some(format!("Digest {}", parts.join(", ")))
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// MD5 o SHA-256 en hexadecimal, con el de Windows (CNG)
fn hash_hex(sha256: bool, data: &[u8]) -> Option<String> {
    let (algorithm, len) = if sha256 { (BCRYPT_SHA256_ALG_HANDLE, 32) } else { (BCRYPT_MD5_ALG_HANDLE, 16) };
    let mut out = [0u8; 32];
    let status = unsafe { BCryptHash(algorithm, None, data, &mut out[..len]) };
    status.is_ok().then(|| hex(&out[..len]))
}

fn cnonce() -> String {
    let mut bytes = [0u8; 8];
    let _ = getrandom::fill(&mut bytes);
    hex(&bytes)
}

// --- La contraseña, con DPAPI --------------------------------------------------------------------

fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
}

/// Lo copia y libera el de Windows
fn take(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    if output.pbData.is_null() {
        return Vec::new();
    }
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { LocalFree(Some(HLOCAL(output.pbData.cast()))) };
    bytes
}

fn protect(data: &[u8]) -> Option<Vec<u8>> {
    let (input, entropy) = (blob(data), blob(ENTROPY));
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe { CryptProtectData(&input, w!("My Dock"), Some(&entropy as *const _), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output) }.ok()?;
    Some(take(output))
}

fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
    let (input, entropy) = (blob(data), blob(ENTROPY));
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe { CryptUnprotectData(&input, None, Some(&entropy as *const _), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output) }.ok()?;
    Some(take(output))
}

// --- Comandos ---------------------------------------------------------------------------------------

/// { configured, source: "saved" | "env" | null, host, port, user, channel, hasPassword, rejected }
#[tauri::command]
pub fn camera_config(camera: State<'_, Camera>) -> Value {
    camera.view()
}

#[tauri::command]
pub fn camera_save(camera: State<'_, Camera>, config: Value) -> Result<Value, String> {
    camera.save(&config)
}

#[tauri::command]
pub fn camera_clear(camera: State<'_, Camera>) -> Value {
    camera.clear()
}

/// Una foto de la cámara (JPEG, sin pasar a base64)
#[tauri::command]
pub async fn camera_snapshot(camera: State<'_, Camera>) -> Result<Response, Fail> {
    camera.snapshot().await.map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes() {
        assert_eq!(hash_hex(false, b"").unwrap(), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hash_hex(false, b"abc").unwrap(), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(hash_hex(true, b"abc").unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    fn response_of(header: &str) -> String {
        let params = parse_params(header.strip_prefix("Digest ").unwrap());
        params.into_iter().find(|(k, _)| k == "response").unwrap().1
    }

    #[test]
    fn digest_like_the_rfcs() {
        // RFC 2617, 3.5
        let challenge = pick_challenge(
            ["Digest realm=\"testrealm@host.com\", qop=\"auth,auth-int\", nonce=\"dcd98b7102dd2f0e8b11d0f600bfb0c093\", opaque=\"5ccc069c403ebaf9f0171e9517f40e41\""]
                .into_iter(),
        )
        .unwrap();
        let header = challenge.authorization("Mufasa", "Circle Of Life", "GET", "/dir/index.html", "0a4f113b").unwrap();
        assert_eq!(response_of(&header), "6629fae49393a05397450978507c4ef1");
        assert!(header.contains("qop=auth, nc=00000001, cnonce=\"0a4f113b\""));
        assert!(header.ends_with("opaque=\"5ccc069c403ebaf9f0171e9517f40e41\""));

        // RFC 7616, 3.9.1: el mismo reto con MD5 y con SHA-256
        let rfc7616 = |algorithm: &str| {
            format!(
                "Digest realm=\"http-auth@example.org\", qop=\"auth, auth-int\", algorithm={algorithm}, nonce=\"7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v\", opaque=\"FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS\""
            )
        };
        let cnonce = "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ";
        for (algorithm, expected) in [("MD5", "8ca523f5e9506fed4657c9700eebdbec"), ("SHA-256", "753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1")] {
            let header = rfc7616(algorithm);
            let challenge = pick_challenge([header.as_str()].into_iter()).unwrap();
            let auth = challenge.authorization("Mufasa", "Circle of Life", "GET", "/dir/index.html", cnonce).unwrap();
            assert_eq!(response_of(&auth), expected, "{algorithm}");
            assert!(auth.contains(&format!("algorithm={algorithm}")));
        }
    }

    #[test]
    fn challenges() {
        // Como el de un XVR Dahua
        let dahua = "Digest realm=\"Login to ABC123\", qop=\"auth\", nonce=\"1234567\", opaque=\"abcdef\", algorithm=\"MD5\"";
        let Some(Challenge::Digest { realm, qop, sha256, sess, .. }) = pick_challenge([dahua].into_iter()) else { panic!() };
        assert_eq!((realm.as_str(), qop, sha256, sess), ("Login to ABC123", true, false, false));
        // Solo básico, o un digest que no se sabe contestar: el básico, si lo hay
        assert_eq!(pick_challenge(["Basic realm=\"x\""].into_iter()), Some(Challenge::Basic));
        assert_eq!(pick_challenge(["Digest realm=\"x\", nonce=\"y\", algorithm=SHA-512-256", "Basic realm=\"x\""].into_iter()), Some(Challenge::Basic));
        assert_eq!(pick_challenge(["Digest realm=\"x\", nonce=\"y\", qop=\"auth-int\""].into_iter()), None);
        assert_eq!(pick_challenge(["Negotiate"].into_iter()), None);
        // Sin qop: el digest del RFC 2069
        let Some(Challenge::Digest { qop: false, .. }) = pick_challenge(["Digest realm=\"x\", nonce=\"y\""].into_iter()) else { panic!() };
        // Básico
        let basic = Challenge::Basic.authorization("Aladdin", "open sesame", "GET", "/", "").unwrap();
        assert_eq!(basic, "Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==");
    }

    #[test]
    fn params_with_commas_and_quotes() {
        let params = parse_params(r#"realm="a, b", nonce=xyz , opaque="say \"hi\"", stale=FALSE"#);
        assert_eq!(
            params,
            vec![
                ("realm".into(), "a, b".into()),
                ("nonce".into(), "xyz".into()),
                ("opaque".into(), "say \"hi\"".into()),
                ("stale".into(), "FALSE".into()),
            ]
        );
    }

    #[test]
    fn hosts() {
        assert_eq!(parse_host("192.168.1.108"), Some(("192.168.1.108".into(), None)));
        assert_eq!(parse_host(" http://192.168.1.108:8080/cgi-bin "), Some(("192.168.1.108".into(), Some(8080))));
        assert_eq!(parse_host("HTTPS://Camara.Local"), Some(("camara.local".into(), None)));
        for bad in ["", "   ", "192.168.1.108:0", "192.168.1.108:99999", "a b", "-x", "[::1]", "cámara", "x@y"] {
            assert_eq!(parse_host(bad), None, "{bad}");
        }
    }

    #[test]
    fn inputs() {
        let ok = json!({ "host": "192.168.1.108", "port": 80, "user": "visor", "password": "secreta", "channel": 2 });
        let config = parse_input(&ok, None, true).unwrap();
        assert_eq!((config.port, config.channel, config.path().as_str()), (80, 2, "/cgi-bin/snapshot.cgi?channel=2"));
        assert_eq!(config.url(), "http://192.168.1.108:80/cgi-bin/snapshot.cgi?channel=2");

        // Sin contraseña: la guardada; sin guardada, no vale
        let no_password = json!({ "host": "192.168.1.108", "user": "visor", "password": "", "channel": 1 });
        assert_eq!(parse_input(&no_password, Some("vieja"), true).unwrap().password, "vieja");
        assert!(parse_input(&no_password, None, true).is_err());
        // El puerto de la dirección, si no viene aparte
        let in_host = json!({ "host": "192.168.1.108:8080", "user": "visor", "password": "x", "channel": 1 });
        assert_eq!(parse_input(&in_host, None, true).unwrap().port, 8080);

        for (key, value) in [("user", json!("vi\"sor")), ("user", json!("")), ("channel", json!(0)), ("channel", json!(300)), ("port", json!(70000)), ("password", json!("a\nb"))] {
            let mut bad = ok.clone();
            bad[key] = value;
            assert!(parse_input(&bad, None, true).is_err(), "{key}");
        }
    }

    #[test]
    fn env_file() {
        let text = "# cámara\nDAHUA_HOST=192.168.1.108\nDAHUA_PORT=80\nDAHUA_USER=visor\nDAHUA_PASSWORD=\"con espacios\"\nDAHUA_CHANNEL=3\n";
        let config = from_env_text(text).unwrap();
        assert_eq!((config.host.as_str(), config.port, config.user.as_str(), config.password.as_str(), config.channel), ("192.168.1.108", 80, "visor", "con espacios", 3));
        // Sin contraseña (como la plantilla) no cuenta
        assert!(from_env_text("DAHUA_HOST=192.168.1.108\nDAHUA_USER=\nDAHUA_PASSWORD=\n").is_none());
    }

    #[test]
    fn password_round_trip() {
        let sealed = protect("contraseña de prueba".as_bytes()).unwrap();
        assert!(!sealed.windows(6).any(|w| w == b"prueba"));
        assert_eq!(unprotect(&sealed).unwrap(), "contraseña de prueba".as_bytes());
        // Sin la entropía del dock, no se descifra
        let input = blob(&sealed);
        let mut output = CRYPT_INTEGER_BLOB::default();
        let plain = unsafe { CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output) };
        assert!(plain.is_err());
    }

    #[test]
    fn saved_file() {
        let dir = std::env::temp_dir().join(format!("my-dock-camera-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("camera.json");
        let camera = Camera::new(path.clone());
        let saved = camera.save(&json!({ "host": "192.168.1.108", "port": 80, "user": "visor", "password": "secreta", "channel": 1 })).unwrap();
        assert_eq!(saved["source"], "saved");
        assert_eq!(saved["hasPassword"], true);
        assert!(saved.get("password").is_none());
        // En el archivo, cifrada
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains("secreta"));
        // Se lee otra vez; cambiar el canal sin escribir la contraseña la conserva
        let again = Camera::new(path.clone());
        assert_eq!(again.inner.lock().unwrap().saved.as_ref().unwrap().password, "secreta");
        again.save(&json!({ "host": "192.168.1.108", "port": 80, "user": "visor", "password": null, "channel": 2 })).unwrap();
        assert_eq!(Camera::new(path.clone()).inner.lock().unwrap().saved.as_ref().unwrap().channel, 2);
        // Quitarla borra el archivo
        again.clear();
        assert!(!path.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Con la cámara de verdad (.env.local): `cargo test --lib camera::tests::real_camera -- --ignored`
    #[test]
    #[ignore]
    fn real_camera() {
        let camera = Camera::new(std::env::temp_dir().join("my-dock-camera-none.json"));
        let started = std::time::Instant::now();
        let photo = tauri::async_runtime::block_on(camera.snapshot());
        match photo {
            Ok(bytes) => println!("foto: {} KB en {:?}", bytes.len() / 1024, started.elapsed()),
            Err(fail) => panic!("{}: {}", fail.code, fail.message),
        }
    }
}
