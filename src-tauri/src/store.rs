//! Ajustes de la UI en un JSON { "<clave>": "<valor>" }, como electron/store.cjs.
//! Carpeta de datos: ver paths.rs.
//!
//! El renderer los lee de forma síncrona antes de arrancar React con un XHR síncrono al
//! protocolo `dockstore` (Tauri no tiene IPC síncrono como `ipcRenderer.sendSync`).

use crate::paths;
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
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
    pub fn open(app_data: &Path) -> Arc<Self> {
        let path = paths::data_file(app_data, "dock-store.json");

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

    pub fn flush(&self) {
        if let Err(err) = paths::write_atomic(&self.path, &self.snapshot_json()) {
            eprintln!("[store] no se pudieron guardar los ajustes: {err}");
        }
    }
}
