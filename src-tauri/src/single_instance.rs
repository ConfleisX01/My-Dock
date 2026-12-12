//! Una sola instancia, como `requestSingleInstanceLock` en main.cjs: con el inicio automático es
//! fácil abrir el dock dos veces (dos ventanas encima, el puerto 47200 ocupado, helpers duplicados).
//!
//! Relevo en desarrollo: `tauri dev` con un dock ya abierto (el que inicia con Windows, o uno de
//! desarrollo anterior) le pide que se cierre y ocupa su lugar. "Reiniciar" en la bandeja usa el
//! mismo relevo. Una segunda instancia normal (doble clic, inicio automático) solo se cierra.
//!
//! Con objetos con nombre de Windows: un mutex que tiene la instancia abierta (Windows lo suelta
//! solo cuando el proceso termina, aunque sea a la fuerza) y un evento para pedirle que se cierre.
//! No es el plugin single-instance porque ese cierra siempre la segunda y no permite el relevo.

use std::thread;
use tauri::AppHandle;
use windows::Win32::Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{
    CreateEventW, CreateMutexW, EVENT_MODIFY_STATE, INFINITE, OpenEventW, SetEvent, WaitForSingleObject,
};
use windows::core::HSTRING;

// "Local\": por sesión de usuario, como el bloqueo de Electron (que va por carpeta de datos)
const MUTEX: &str = r"Local\MyDock.Tauri.Instance";
const QUIT_EVENT: &str = r"Local\MyDock.Tauri.Quit";
const TAKEOVER_TIMEOUT_MS: u32 = 8000; // margen para que la otra pare helper, servidor y ventana

/// Qué hacer con esta instancia
pub enum Outcome {
    /// Es la única (o tomó el relevo): sigue
    Run,
    /// Ya hay un dock abierto y esta se cierra (código de salida)
    Exit(i32),
}

/// Toma el bloqueo de instancia única; con `takeover` (desarrollo) pide a la abierta que se cierre.
/// Hay que llamarlo desde el hilo principal: el mutex pertenece al hilo que lo toma y se suelta
/// al terminar el proceso.
pub fn acquire(takeover: bool) -> Outcome {
    acquire_named(MUTEX, QUIT_EVENT, takeover)
}

/// La instancia abierta atiende las peticiones de relevo: cierra la app como al salir normalmente
/// (RunEvent::Exit guarda los ajustes y para el helper) y así suelta el mutex.
pub fn watch_takeover(app: AppHandle) {
    watch_named(QUIT_EVENT, move || {
        println!("[dock] Otra instancia toma el relevo (desarrollo o reinicio): cerrando este dock.");
        app.exit(0);
    });
}

// Con los nombres como parámetro para poder probarlo sin tocar un dock abierto
fn acquire_named(mutex_name: &str, event_name: &str, takeover: bool) -> Outcome {
    // Si Windows no deja crear el mutex, mejor arrancar que no abrir nunca el dock
    let Ok(mutex) = (unsafe { CreateMutexW(None, true, &HSTRING::from(mutex_name)) }) else {
        return Outcome::Run;
    };
    if unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
        return Outcome::Run; // el handle se queda abierto toda la vida del proceso
    }

    if !takeover {
        println!("[dock] Ya hay un dock abierto: esta instancia se cierra.");
        return Outcome::Exit(0);
    }

    println!("[dock] Hay otro dock abierto: pidiéndole que se cierre para tomar su lugar…");
    if let Ok(event) = unsafe { OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(event_name)) } {
        unsafe {
            let _ = SetEvent(event);
            let _ = CloseHandle(event);
        }
    }

    // WAIT_ABANDONED: la otra terminó sin soltarlo (lo normal al salir); el mutex pasa a ser nuestro
    let result = unsafe { WaitForSingleObject(mutex, TAKEOVER_TIMEOUT_MS) };
    if result == WAIT_OBJECT_0 || result == WAIT_ABANDONED {
        return Outcome::Run;
    }
    eprintln!(
        "\n[dock] El otro dock no se cerró a tiempo (puede ser una versión sin relevo, como la de Electron).\
         \n[dock] Ciérralo a mano y vuelve a ejecutar \"npx tauri dev\".\n"
    );
    Outcome::Exit(1)
}

fn watch_named(event_name: &str, on_quit: impl FnOnce() + Send + 'static) {
    let Ok(event) = (unsafe { CreateEventW(None, false, false, &HSTRING::from(event_name)) }) else {
        return;
    };
    let raw = event.0 as isize; // HANDLE no es Send
    thread::spawn(move || {
        let event = HANDLE(raw as *mut _);
        if unsafe { WaitForSingleObject(event, INFINITE) } == WAIT_OBJECT_0 {
            on_quit();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};
    use std::time::Duration;

    const ROLE: &str = "MYDOCK_SINGLE_INSTANCE_ROLE";
    const NAMES: &str = "MYDOCK_SINGLE_INSTANCE_NAMES";

    /// Lanza este mismo binario de pruebas ejecutando solo `child` con un papel
    fn spawn_as(role: &str, names: &str) -> Command {
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args(["--exact", "single_instance::tests::child", "--nocapture", "--test-threads=1"])
            .env(ROLE, role)
            .env(NAMES, names);
        cmd
    }

    /// Proceso hijo: no hace nada salvo que lo lance `processes`
    #[test]
    fn child() {
        let (Ok(role), Ok(names)) = (std::env::var(ROLE), std::env::var(NAMES)) else { return };
        let (mutex, event) = (format!(r"Local\{names}.Instance"), format!(r"Local\{names}.Quit"));
        match role.as_str() {
            // La instancia abierta: se cierra (código 0) cuando otra pide el relevo
            "hold" => {
                assert!(matches!(acquire_named(&mutex, &event, false), Outcome::Run));
                watch_named(&event, || std::process::exit(0));
                println!("ready");
                thread::sleep(Duration::from_secs(20));
                std::process::exit(2); // nadie pidió el relevo
            }
            "second" => std::process::exit(match acquire_named(&mutex, &event, false) {
                Outcome::Exit(0) => 10,
                _ => 11,
            }),
            "takeover" => std::process::exit(match acquire_named(&mutex, &event, true) {
                Outcome::Run => 20,
                _ => 21,
            }),
            _ => unreachable!(),
        }
    }

    #[test]
    fn processes() {
        // Nombres únicos: la prueba nunca toca un dock de verdad
        let names = format!("MyDock.Test.{}", std::process::id());

        let mut holder = spawn_as("hold", &names).stdout(Stdio::piped()).spawn().unwrap();
        let mut lines = BufReader::new(holder.stdout.take().unwrap()).lines();
        assert!(lines.any(|l| l.is_ok_and(|l| l.trim_end().ends_with("ready"))), "la primera instancia no arrancó");

        // Una segunda instancia normal se cierra y deja a la primera tranquila
        assert_eq!(spawn_as("second", &names).status().unwrap().code(), Some(10));

        // Una de desarrollo pide el relevo: la primera se cierra y esta sigue
        assert_eq!(spawn_as("takeover", &names).status().unwrap().code(), Some(20));
        assert_eq!(holder.wait().unwrap().code(), Some(0));
    }
}
