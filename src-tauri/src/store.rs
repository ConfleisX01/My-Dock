//! Ajustes de la UI en un JSON { "<clave>": "<valor>" }, como electron/store.cjs.
//!
//! La prueba usa su propia carpeta (%APPDATA%\my-dock-tauri-spike) para no pisar los ajustes del
//! dock de Electron; la primera vez copia los de %APPDATA%\my-dock como punto de partida.
//!
//! El renderer los lee de forma síncrona antes de arrancar React con un XHR síncrono al
//! protocolo `dockstore` (Tauri no tiene IPC síncrono como `ipcRenderer.sendSync`).

use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_VALUE: usize = 6 * 1024 * 1024;
const WRITE_DELAY: Duration = Duration::from_millis(300);

pub struct Store {
    path: PathBuf,
    data: Mutex<Map<String, Value>>,
    dirty: AtomicBool,
}

/// Mismo patrón que KEY_PATTERN en store.cjs: ^my-dock:[\w:-]{1,64}$
fn valid_key(key: &str) -> bool {
    key.strip_prefix("my-dock:").is_some_and(|rest| {
        (1..=64).contains(&rest.chars().count())
            && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':' || c == '-')
    })
}

impl Store {
    pub fn open(app_data: PathBuf) -> Arc<Self> {
        let path = app_data.join("my-dock-tauri-spike").join("dock-store.json");
        let legacy = app_data.join("my-dock").join("dock-store.json");

        if !path.exists() && legacy.exists() {
            let _ = fs::create_dir_all(path.parent().unwrap());
            match fs::copy(&legacy, &path) {
                Ok(_) => println!("[store] ajustes copiados de {}", legacy.display()),
                Err(err) => eprintln!("[store] no se pudieron copiar los ajustes de Electron: {err}"),
            }
        }

        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
            .map(|map| map.into_iter().filter(|(k, v)| valid_key(k) && v.is_string()).collect())
            .unwrap_or_default();

        let store = Arc::new(Self { path, data: Mutex::new(data), dirty: AtomicBool::new(false) });

        // Agrupa escrituras seguidas (p. ej. arrastrar un slider)
        let flusher = Arc::clone(&store);
        std::thread::spawn(move || loop {
            std::thread::sleep(WRITE_DELAY);
            if flusher.dirty.swap(false, Ordering::AcqRel) {
                flusher.flush();
            }
        });

        store
    }

    pub fn snapshot_json(&self) -> String {
        serde_json::to_string(&*self.data.lock().unwrap()).unwrap_or_else(|_| "{}".into())
    }

    pub fn set(&self, key: String, value: String) {
        if !valid_key(&key) || value.len() > MAX_VALUE {
            return;
        }
        self.data.lock().unwrap().insert(key, Value::String(value));
        self.dirty.store(true, Ordering::Release);
    }

    pub fn remove(&self, key: &str) {
        if self.data.lock().unwrap().remove(key).is_some() {
            self.dirty.store(true, Ordering::Release);
        }
    }

    /// Escritura atómica: si se corta a medias, el archivo anterior sigue intacto
    pub fn flush(&self) {
        let json = self.snapshot_json();
        let tmp = self.path.with_extension("json.tmp");
        let result = fs::create_dir_all(self.path.parent().unwrap())
            .and_then(|_| fs::write(&tmp, json))
            .and_then(|_| fs::rename(&tmp, &self.path));
        if let Err(err) = result {
            eprintln!("[store] no se pudieron guardar los ajustes: {err}");
        }
    }
}
