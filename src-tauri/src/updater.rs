//! Actualizaciones automáticas (tauri-plugin-updater con GitHub Releases).
//!
//! La UI pide comprobar (al arrancar y cada pocas horas, si no se desactivó en Configuración ›
//! Inicio y actualizaciones, o con "Buscar ahora"). Si hay una versión nueva se descarga en segundo plano y queda
//! lista: la isla de actividad avisa y, al aceptar, se instala. En Windows el plugin lanza el
//! instalador y cierra la app con std::process::exit, así que antes (`on_before_exit`) se hace la
//! misma limpieza que al salir: ajustes, barra de tareas de Windows, helper y servicio de Hue.
//!
//! El estado va a la UI con el evento "updater:status":
//!   { status, current, version, notes, error, progress, checkedAt }
//! status: idle · checking · downloading · ready · up-to-date · error

use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

pub struct Updater {
    inner: Mutex<Inner>,
    /// Una sola comprobación o instalación a la vez
    busy: tokio::sync::Mutex<()>,
    /// Limpieza antes de que el instalador cierre la app
    before_exit: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Default)]
struct Inner {
    status: &'static str,
    version: Option<String>,
    notes: Option<String>,
    error: Option<String>,
    progress: Option<f64>,
    checked_at: Option<u64>,
    /// Descargada y verificada, lista para instalar
    ready: Option<(Update, Vec<u8>)>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Updater {
    pub fn new(before_exit: impl Fn() + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            inner: Mutex::new(Inner { status: "idle", ..Default::default() }),
            busy: tokio::sync::Mutex::new(()),
            before_exit: Arc::new(before_exit),
        })
    }

    pub fn snapshot(&self, app: &AppHandle) -> Value {
        let inner = self.inner.lock().unwrap();
        json!({
            "status": inner.status,
            "current": app.package_info().version.to_string(),
            "version": inner.version,
            "notes": inner.notes,
            "error": inner.error,
            "progress": inner.progress,
            "checkedAt": inner.checked_at,
        })
    }

    fn set(&self, app: &AppHandle, change: impl FnOnce(&mut Inner)) {
        change(&mut self.inner.lock().unwrap());
        let _ = app.emit("updater:status", self.snapshot(app));
    }

    /// Comprueba si hay versión nueva y, si la hay, la descarga. Devuelve el estado final
    pub async fn check(&self, app: &AppHandle) -> Value {
        // Ya hay una en curso, o una lista para instalar: no se repite
        let Ok(_busy) = self.busy.try_lock() else { return self.snapshot(app) };
        if self.inner.lock().unwrap().ready.is_some() {
            return self.snapshot(app);
        }
        self.set(app, |s| {
            s.status = "checking";
            s.error = None;
            s.progress = None;
        });

        let before_exit = Arc::clone(&self.before_exit);
        let update = match app.updater_builder().on_before_exit(move || before_exit()).build() {
            Ok(updater) => updater.check().await,
            Err(err) => Err(err),
        };
        let update = match update {
            Ok(Some(update)) => update,
            Ok(None) => {
                self.set(app, |s| {
                    s.status = "up-to-date";
                    s.version = None;
                    s.checked_at = Some(now_ms());
                });
                return self.snapshot(app);
            }
            Err(err) => {
                eprintln!("[actualizaciones] no se pudo comprobar: {err}");
                self.set(app, |s| {
                    s.status = "error";
                    s.error = Some(friendly(&err.to_string()));
                    s.checked_at = Some(now_ms());
                });
                return self.snapshot(app);
            }
        };

        let version = update.version.clone();
        println!("[actualizaciones] versión {version} disponible; descargando");
        self.set(app, |s| {
            s.status = "downloading";
            s.version = Some(version.clone());
            s.notes = update.body.clone().filter(|b| !b.trim().is_empty());
            s.progress = Some(0.0);
        });

        // Progreso a la UI de 5 en 5 %, no en cada trozo
        let mut received = 0u64;
        let mut last = 0u64;
        let result = update
            .download(
                |chunk, total| {
                    received += chunk as u64;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        let pct = received * 100 / total;
                        if pct >= last + 5 {
                            last = pct;
                            self.set(app, |s| s.progress = Some(pct as f64 / 100.0));
                        }
                    }
                },
                || {},
            )
            .await;

        match result {
            Ok(bytes) => {
                println!("[actualizaciones] versión {version} lista para instalar");
                self.set(app, |s| {
                    s.status = "ready";
                    s.progress = Some(1.0);
                    s.checked_at = Some(now_ms());
                    s.ready = Some((update, bytes));
                });
            }
            Err(err) => {
                eprintln!("[actualizaciones] falló la descarga: {err}");
                self.set(app, |s| {
                    s.status = "error";
                    s.error = Some(friendly(&err.to_string()));
                    s.progress = None;
                    s.checked_at = Some(now_ms());
                });
            }
        }
        self.snapshot(app)
    }

    /// Instala la descargada: lanza el instalador y la app se cierra (y vuelve a abrirse al
    /// terminar). Si no hay ninguna lista o falla, devuelve el estado con el error
    pub async fn install(self: &Arc<Self>, app: &AppHandle) -> Value {
        let Ok(_busy) = self.busy.try_lock() else { return self.snapshot(app) };
        let Some((update, bytes)) = self.inner.lock().unwrap().ready.take() else {
            return self.snapshot(app);
        };
        // Si funciona, no vuelve: el proceso termina dentro de install
        let result = tauri::async_runtime::spawn_blocking(move || update.install(&bytes).map(|_| ()).map_err(|e| e.to_string())).await;
        let error = match result {
            Ok(Ok(())) => return self.snapshot(app),
            Ok(Err(err)) => err,
            Err(err) => err.to_string(),
        };
        eprintln!("[actualizaciones] no se pudo instalar: {error}");
        self.set(app, |s| {
            s.status = "error";
            s.error = Some(format!("No se pudo instalar: {error}"));
        });
        self.snapshot(app)
    }
}

/// Errores del plugin en palabras de la UI
fn friendly(error: &str) -> String {
    let lower = error.to_lowercase();
    if lower.contains("404") || lower.contains("could not fetch a valid release json") {
        "No hay ninguna versión publicada todavía".into()
    } else if lower.contains("signature") {
        "La descarga no tiene una firma válida: no se instala".into()
    } else if lower.contains("dns") || lower.contains("connect") || lower.contains("timed out") || lower.contains("network") {
        "Sin conexión con GitHub".into()
    } else {
        format!("No se pudo comprobar: {error}")
    }
}

#[cfg(test)]
mod tests {
    use super::friendly;

    #[test]
    fn friendly_errors() {
        assert_eq!(friendly("Could not fetch a valid release JSON from the remote"), "No hay ninguna versión publicada todavía");
        assert_eq!(friendly("the signature verification failed"), "La descarga no tiene una firma válida: no se instala");
        assert!(friendly("algo raro").starts_with("No se pudo comprobar"));
    }
}
