//! Tus gastos (src/lib/expenses.ts) en un CSV para Excel: con BOM, para que lea bien las tildes.
//! El texto lo arma la UI; aquí solo se le pone nombre y se escribe donde elegiste.

use std::io;
use std::path::Path;

/// Lo más que se escribe: unos 4000 movimientos ocupan menos de 1 MB
const MAX_CSV: usize = 8 * 1024 * 1024;

/// Un nombre de archivo válido en Windows que acaba en .csv («Gastos diciembre 2026.csv»)
pub fn file_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '-' } else { c }).collect();
    let trimmed = clean.trim().trim_end_matches('.').trim();
    let base: String = (if trimmed.is_empty() { "Gastos" } else { trimmed }).chars().take(80).collect();
    if base.to_lowercase().ends_with(".csv") {
        base
    } else {
        format!("{base}.csv")
    }
}

/// Escribe el CSV con BOM (UTF-8). Error si es demasiado grande
pub fn write_csv(path: &Path, csv: &str) -> io::Result<()> {
    if csv.len() > MAX_CSV {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "el CSV es demasiado grande"));
    }
    let mut bytes = Vec::with_capacity(csv.len() + 3);
    bytes.extend_from_slice(b"\xEF\xBB\xBF");
    bytes.extend_from_slice(csv.as_bytes());
    std::fs::write(path, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_valid_and_end_in_csv() {
        assert_eq!(file_name("Gastos diciembre 2026"), "Gastos diciembre 2026.csv");
        assert_eq!(file_name("Gastos.CSV"), "Gastos.CSV", "ya lo lleva");
        assert_eq!(file_name(r#"a/b\c:d*e?f"g<h>i|j"#), "a-b-c-d-e-f-g-h-i-j.csv");
        assert_eq!(file_name("  ...  "), "Gastos.csv", "vacío: el de siempre");
        assert_eq!(file_name("nombre."), "nombre.csv", "Windows no admite el punto final");
        assert_eq!(file_name(&"x".repeat(200)).chars().count(), 84, "80 y la extensión");
    }

    #[test]
    fn writes_with_bom_and_refuses_huge_files() {
        let dir = std::env::temp_dir().join(format!("my-dock-expenses-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("prueba.csv");
        write_csv(&path, "Fecha,Monto\r\n2026-12-26,-120.00").unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[..3], b"\xEF\xBB\xBF");
        assert_eq!(&bytes[3..], "Fecha,Monto\r\n2026-12-26,-120.00".as_bytes());
        assert!(write_csv(&path, &"x".repeat(MAX_CSV + 1)).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
