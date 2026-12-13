//! Archivos de datos del dock.
//!
//! Van en %APPDATA%\My Dock. La primera vez que se pide uno que no existe se copia de la carpeta
//! de una versión anterior, si lo tiene: la de cuando la versión con Tauri era una prueba
//! (%APPDATA%\my-dock-tauri-spike) y, si no, la de la versión con Electron (%APPDATA%\my-dock).
//! Así se conservan los ajustes, los iconos, el token del teléfono y las escenas de Hue. Las
//! carpetas anteriores no se tocan.

use std::fs;
use std::path::{Path, PathBuf};

const DATA_DIR: &str = "My Dock";
/// De dónde copiar, en orden: la primera que tenga el archivo
const PREVIOUS_DIRS: [&str; 2] = ["my-dock-tauri-spike", "my-dock"];

pub fn data_file(app_data: &Path, name: &str) -> PathBuf {
    let path = app_data.join(DATA_DIR).join(name);
    if path.exists() {
        return path;
    }

    let previous = PREVIOUS_DIRS.iter().map(|dir| app_data.join(dir).join(name)).find(|p| p.exists());
    if let Some(previous) = previous {
        let _ = fs::create_dir_all(path.parent().unwrap());
        match fs::copy(&previous, &path) {
            Ok(_) => println!("[datos] {name} copiado de {}", previous.display()),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_from_the_newest_previous_dir() {
        let root = std::env::temp_dir().join(format!("my-dock-paths-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for (dir, text) in [("my-dock", "electron"), ("my-dock-tauri-spike", "prueba")] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join("a.json"), text).unwrap();
        }
        fs::write(root.join("my-dock").join("b.json"), "solo electron").unwrap();

        // La de la prueba de Tauri gana a la de Electron
        let a = data_file(&root, "a.json");
        assert_eq!(a, root.join("My Dock").join("a.json"));
        assert_eq!(fs::read_to_string(&a).unwrap(), "prueba");
        assert_eq!(fs::read_to_string(data_file(&root, "b.json")).unwrap(), "solo electron");

        // Una vez copiado, no se vuelve a copiar encima
        fs::write(&a, "nuevo").unwrap();
        assert_eq!(fs::read_to_string(data_file(&root, "a.json")).unwrap(), "nuevo");

        // Sin anterior: la ruta nueva, sin crear nada
        let c = data_file(&root, "c.json");
        assert!(!c.exists());
        // Las carpetas anteriores quedan intactas
        assert!(root.join("my-dock-tauri-spike").join("a.json").exists());
        let _ = fs::remove_dir_all(&root);
    }
}
