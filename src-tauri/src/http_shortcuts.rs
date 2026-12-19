//! Atajos de HTTP Shortcuts (Android) para el menú Compartir: archivos, textos y enlaces a la PC, y
//! traer lo copiado en la PC.
//!
//! HTTP Shortcuts (ch.rmy.android.http_shortcuts, gratis y de código abierto) importa atajos desde
//! una URL: https://http-shortcuts.rmy.ch/import?url=<url> abre la app con la URL puesta y basta
//! con confirmar. Aquí se genera ese archivo con la dirección de la PC y el token ya puestos: un
//! .zip con shortcuts.json, que es como exporta la propia app.
//!
//! Formato de exportación de la app (versión 92, legible desde la 90: el de HTTP Shortcuts 4.10):
//! - "Enviar a la PC" manda los archivos como form-data en un parámetro de varios archivos
//!   (`file_picker_multi`): con eso aparece en el menú Compartir al compartir fotos o cualquier
//!   otro archivo, y recibe todos los elegidos en una sola petición.
//! - "Copiar en la PC" y "Abrir en la PC" mandan como cuerpo una variable global de texto marcada
//!   para recibir lo compartido (`isShareText`): aparecen al compartir un texto o un enlace (la app
//!   pregunta cuál de los dos) y, abiertos a mano, piden el texto.
//! - "Portapapeles de la PC" trae lo copiado en la PC y lo copia en el teléfono (con un script).
//!
//! Las respuestas (un texto corto, por `?reply=text`) salen en un aviso emergente. Los ids son
//! fijos: volver a importarlo (p. ej. tras cambiar el token) actualiza los mismos atajos en vez de
//! crear otros.

use serde_json::{Value, json};

const VERSION: u64 = 92;
const COMPATIBILITY_VERSION: u64 = 90;
const CATEGORY_ID: &str = "5b0c3f0e-6d3a-4f1e-9a57-2d1c8e7f4a01";
const SEND_ID: &str = "8e2a9c41-0b7d-4c55-b3e6-71f0d2a9c5b2";
const COPY_ID: &str = "2f6b8d10-4c3e-4e7a-a5d9-93b1c0e8f264";
const OPEN_ID: &str = "9a4e1c72-58d3-4b0f-8e26-d17f3a5b60c9";
const CLIPBOARD_ID: &str = "e3b75f08-6a21-4dc9-b4f8-2c59a0e1d7b6";
/// Variable global con lo compartido (o lo que se escriba al abrir el atajo a mano)
const TEXT_VARIABLE_ID: &str = "c7d1e5a2-3f4b-4a8e-9b61-0e2d4f7a8c13";
const TEXT_VARIABLE_KEY: &str = "my_dock_texto"; // [A-Za-z0-9_]{1,30}
/// Varios archivos grandes por Wi-Fi pueden tardar
const UPLOAD_TIMEOUT_MS: u64 = 5 * 60 * 1000;
const TEXT_TIMEOUT_MS: u64 = 30 * 1000;
/// Lo que hace "Portapapeles de la PC" con la respuesta
const COPY_SCRIPT: &str = "copyToClipboard(response.body);\nshowToast('✓ Copiado en el teléfono');";

/// Respuesta en un aviso emergente: el texto de la PC si salió bien, el error si no
fn toast() -> Value {
    json!({ "uiType": "toast", "successOutput": "response", "failureOutput": "detailed" })
}

/// Un atajo que manda la variable de texto como cuerpo a `url`
fn text_shortcut(id: &str, name: &str, description: &str, url: String, auth: &Value) -> Value {
    json!({
        "id": id,
        "name": name,
        "description": description,
        "method": "POST",
        "url": url,
        "headers": [auth],
        "requestBodyType": "custom_text",
        "contentType": "text/plain; charset=utf-8",
        "bodyContent": format!("{{{{{TEXT_VARIABLE_ID}}}}}"),
        "timeout": TEXT_TIMEOUT_MS,
        "responseHandling": toast(),
    })
}

/// shortcuts.json con los atajos de My Dock. `base`: http://<ip>:<puerto>
pub fn export(base: &str, token: &str) -> Value {
    let auth = json!({ "key": "Authorization", "value": format!("Bearer {token}") });
    json!({
        "version": VERSION,
        "compatibilityVersion": COMPATIBILITY_VERSION,
        "categories": [{
            "id": CATEGORY_ID,
            "name": "My Dock",
            "shortcuts": [
                {
                    "id": SEND_ID,
                    "name": "Enviar a la PC",
                    "description": "Fotos y archivos a la PC por la red local",
                    "method": "POST",
                    "url": format!("{base}/share/upload?reply=text"),
                    "headers": [auth],
                    "requestBodyType": "form_data",
                    "parameters": [{
                        "key": "files",
                        "type": "file",
                        "fileUploadOptions": { "fileUploadType": "file_picker_multi" },
                    }],
                    "timeout": UPLOAD_TIMEOUT_MS,
                    "responseHandling": toast(),
                },
                text_shortcut(COPY_ID, "Copiar en la PC", "Texto o enlace al portapapeles de la PC", format!("{base}/share/copy?reply=text"), &auth),
                text_shortcut(OPEN_ID, "Abrir en la PC", "El enlace, en el navegador de la PC", format!("{base}/share/open?reply=text"), &auth),
                {
                    "id": CLIPBOARD_ID,
                    "name": "Portapapeles de la PC",
                    "description": "Copia en el teléfono lo copiado en la PC",
                    "method": "GET",
                    "url": format!("{base}/share/clipboard?reply=text"),
                    "headers": [auth],
                    "timeout": TEXT_TIMEOUT_MS,
                    "codeOnSuccess": COPY_SCRIPT,
                    // El aviso lo pone el script (la respuesta es lo copiado: no se enseña)
                    "responseHandling": { "uiType": "toast", "successOutput": "none", "failureOutput": "detailed" },
                },
            ],
        }],
        "variables": [{
            "id": TEXT_VARIABLE_ID,
            "key": TEXT_VARIABLE_KEY,
            "type": "text",
            "title": "Texto para la PC",
            "message": "Escribe o pega un texto o un enlace",
            "isShareText": true,
            "isMultiline": true,
        }],
    })
}

/// El .zip que importa la app
pub fn export_zip(base: &str, token: &str) -> Vec<u8> {
    let json = serde_json::to_vec_pretty(&export(base, token)).unwrap();
    stored_zip("shortcuts.json", &json)
}

/// ZIP de un solo archivo sin comprimir (método 0): no hace falta más para un JSON pequeño
fn stored_zip(name: &str, data: &[u8]) -> Vec<u8> {
    const DOS_DATE: u16 = 0x21; // 1980-01-01
    let crc = crc32fast::hash(data);
    let size = data.len() as u32;
    let name_len = name.len() as u16;
    let mut out = Vec::with_capacity(data.len() + 2 * name.len() + 100);

    // Cabecera local
    out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
    for value in [20u16, 0, 0, 0, DOS_DATE] {
        out.extend_from_slice(&value.to_le_bytes()); // versión, opciones, método, hora, fecha
    }
    for value in [crc, size, size] {
        out.extend_from_slice(&value.to_le_bytes());
    }
    out.extend_from_slice(&name_len.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // sin campo extra
    out.extend_from_slice(name.as_bytes());
    out.extend_from_slice(data);

    // Directorio central
    let central = out.len() as u32;
    out.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
    for value in [20u16, 20, 0, 0, 0, DOS_DATE] {
        out.extend_from_slice(&value.to_le_bytes()); // hecho con, necesita, opciones, método, hora, fecha
    }
    for value in [crc, size, size] {
        out.extend_from_slice(&value.to_le_bytes());
    }
    for value in [name_len, 0, 0, 0, 0] {
        out.extend_from_slice(&value.to_le_bytes()); // nombre, extra, comentario, disco, atributos internos
    }
    out.extend_from_slice(&0u32.to_le_bytes()); // atributos externos
    out.extend_from_slice(&0u32.to_le_bytes()); // posición de la cabecera local
    out.extend_from_slice(name.as_bytes());
    let central_size = out.len() as u32 - central;

    // Fin del directorio central
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    for value in [0u16, 0, 1, 1] {
        out.extend_from_slice(&value.to_le_bytes()); // disco, disco del directorio, entradas aquí, entradas
    }
    out.extend_from_slice(&central_size.to_le_bytes());
    out.extend_from_slice(&central.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // sin comentario
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts() {
        let base = export("http://192.168.0.5:47200", "tok");
        assert_eq!(base["version"], 92);
        let shortcuts = base["categories"][0]["shortcuts"].as_array().unwrap();
        let names: Vec<&str> = shortcuts.iter().map(|s| s["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Enviar a la PC", "Copiar en la PC", "Abrir en la PC", "Portapapeles de la PC"]);
        for shortcut in shortcuts {
            assert_eq!(shortcut["headers"][0]["value"], "Bearer tok");
            assert!(shortcut["url"].as_str().unwrap().starts_with("http://192.168.0.5:47200/share/"));
            assert!(shortcut["url"].as_str().unwrap().ends_with("?reply=text"));
        }

        let send = &shortcuts[0];
        assert_eq!(send["requestBodyType"], "form_data");
        assert_eq!(send["parameters"][0]["fileUploadOptions"]["fileUploadType"], "file_picker_multi");

        // Copiar y Abrir: la variable compartida como cuerpo, con el formato {{id}}
        let variable = &base["variables"][0];
        assert_eq!(variable["isShareText"], true);
        assert_eq!(variable["type"], "text");
        let key = variable["key"].as_str().unwrap();
        assert!(!key.is_empty() && key.len() <= 30 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
        for (shortcut, path) in [(&shortcuts[1], "/share/copy"), (&shortcuts[2], "/share/open")] {
            assert_eq!(shortcut["method"], "POST");
            assert_eq!(shortcut["requestBodyType"], "custom_text");
            assert_eq!(shortcut["bodyContent"], format!("{{{{{}}}}}", variable["id"].as_str().unwrap()));
            assert!(shortcut["url"].as_str().unwrap().contains(path));
        }

        let clipboard = &shortcuts[3];
        assert_eq!(clipboard["method"], "GET");
        assert_eq!(clipboard["codeOnSuccess"], "copyToClipboard(response.body);\nshowToast('✓ Copiado en el teléfono');");
        assert!(clipboard.get("bodyContent").is_none() && clipboard.get("parameters").is_none(), "no debe salir en el menú Compartir");

        // Ids únicos y con forma de UUID (los exige la app)
        let mut ids: Vec<&str> = shortcuts.iter().map(|s| s["id"].as_str().unwrap()).collect();
        ids.extend([base["categories"][0]["id"].as_str().unwrap(), variable["id"].as_str().unwrap()]);
        for id in &ids {
            assert!(uuid::Uuid::parse_str(id).is_ok(), "{id}");
        }
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 6);
    }

    #[test]
    fn zip_layout() {
        let data = b"{\"hola\": 1}";
        let zip = stored_zip("shortcuts.json", data);
        let u16_at = |at: usize| u16::from_le_bytes([zip[at], zip[at + 1]]);
        let u32_at = |at: usize| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap());
        assert_eq!(u32_at(0), 0x0403_4b50);
        assert_eq!(u32_at(14), crc32fast::hash(data));
        assert_eq!(u32_at(18) as usize, data.len());
        assert_eq!(&zip[30..44], b"shortcuts.json");
        assert_eq!(&zip[44..44 + data.len()], data);
        // El final apunta al directorio central, que apunta a la cabecera local
        let end = zip.len() - 22;
        assert_eq!(u32_at(end), 0x0605_4b50);
        assert_eq!(u16_at(end + 10), 1);
        let central = u32_at(end + 16) as usize;
        assert_eq!(u32_at(central), 0x0201_4b50);
        assert_eq!(u32_at(central + 42), 0);
        assert_eq!(&zip[central + 46..central + 60], b"shortcuts.json");
        assert_eq!(u32_at(end + 12) as usize, end - central);
    }
}
