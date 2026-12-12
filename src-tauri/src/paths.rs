//! Archivos de datos del dock.
//!
//! Van en %APPDATA%\my-dock-tauri-spike. La primera vez que se pide uno se copia el de la versión
//! anterior del dock (%APPDATA%\my-dock), si existe: así se conservan los ajustes, los iconos y
//! el token del teléfono.

use std::fs;
use std::path::{Path, PathBuf};

const SPIKE_DIR: &str = "my-dock-tauri-spike";
const LEGACY_DIR: &str = "my-dock";

pub fn data_file(app_data: &Path, name: &str) -> PathBuf {
    let path = app_data.join(SPIKE_DIR).join(name);
    let legacy = app_data.join(LEGACY_DIR).join(name);

    if !path.exists() && legacy.exists() {
        let _ = fs::create_dir_all(path.parent().unwrap());
        match fs::copy(&legacy, &path) {
            Ok(_) => println!("[datos] {name} copiado de {}", legacy.display()),
            Err(err) => eprintln!("[datos] no se pudo copiar {name} de la versión anterior: {err}"),
        }
    }
    path
}

/// Escritura atómica: si se corta a medias, el archivo anterior sigue intacto
pub fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    fs::create_dir_all(path.parent().unwrap())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents)?;
    fs::rename(&tmp, path)
}
