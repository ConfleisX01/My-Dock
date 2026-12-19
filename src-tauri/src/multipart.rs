//! Lector de cuerpos multipart/form-data (RFC 7578) por partes y sin cargarlos en memoria.
//!
//! Lo usan las subidas de imágenes del teléfono (share.rs): HTTP Shortcuts en Android, curl -F,
//! formularios... Cada parte se lee como un `Read` que termina en el siguiente delimitador; lo que
//! no se lea de una parte se descarta al pedir la siguiente.

use std::io::{self, Read};

const CHUNK: usize = 64 * 1024;
/// Cabeceras de una parte (nombre, archivo y tipo: con esto sobra)
const MAX_HEAD: usize = 16 * 1024;

/// `boundary` de un Content-Type multipart/form-data (con o sin comillas)
pub fn boundary(content_type: &str) -> Option<String> {
    let (kind, params) = content_type.split_once(';')?;
    if !kind.trim().eq_ignore_ascii_case("multipart/form-data") {
        return None;
    }
    let value = params_of(params).into_iter().find(|(key, _)| key.eq_ignore_ascii_case("boundary"))?.1;
    (1..=70).contains(&value.len()).then_some(value)
}

/// Parámetros `clave=valor` separados por `;`, con valores entre comillas (y `\"` dentro)
fn params_of(text: &str) -> Vec<(String, String)> {
    let mut params = Vec::new();
    let mut chars = text.chars().peekable();
    loop {
        while chars.next_if(|c| *c == ';' || c.is_whitespace()).is_some() {}
        let key: String = std::iter::from_fn(|| chars.next_if(|c| *c != '=' && *c != ';')).collect();
        if key.is_empty() && chars.peek().is_none() {
            return params;
        }
        let mut value = String::new();
        if chars.next_if_eq(&'=').is_some() {
            if chars.next_if_eq(&'"').is_some() {
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' => value.extend(chars.next()),
                        c => value.push(c),
                    }
                }
            } else {
                value = std::iter::from_fn(|| chars.next_if(|c| *c != ';')).collect::<String>().trim().to_owned();
            }
        }
        params.push((key.trim().to_ascii_lowercase(), value));
    }
}

/// `filename*=UTF-8''caf%C3%A9.jpg` (RFC 5987)
fn ext_value(value: &str) -> Option<String> {
    let (charset, rest) = value.split_once('\'')?;
    let (_lang, encoded) = rest.split_once('\'')?;
    charset.eq_ignore_ascii_case("utf-8").then(|| crate::share::percent_decode(encoded))
}

#[derive(Debug, Default, PartialEq)]
pub struct Part {
    /// name del campo
    pub name: String,
    /// Nombre del archivo, si la parte es un archivo (filename* gana a filename)
    pub filename: Option<String>,
    pub content_type: Option<String>,
}

fn parse_head(head: &[u8]) -> Part {
    let mut part = Part::default();
    for line in String::from_utf8_lossy(head).split("\r\n") {
        let Some((key, value)) = line.split_once(':') else { continue };
        if key.trim().eq_ignore_ascii_case("content-disposition") {
            let mut extended = None;
            for (key, value) in params_of(value.split_once(';').map_or("", |(_, rest)| rest)) {
                match key.as_str() {
                    "name" => part.name = value,
                    "filename" => part.filename = Some(value),
                    "filename*" => extended = ext_value(&value),
                    _ => {}
                }
            }
            if extended.is_some() {
                part.filename = extended;
            }
        } else if key.trim().eq_ignore_ascii_case("content-type") {
            part.content_type = Some(value.trim().to_owned());
        }
    }
    part
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.to_owned())
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    let first = *needle.first()?;
    let mut from = 0;
    while from + needle.len() <= haystack.len() {
        let at = from + haystack[from..=haystack.len() - needle.len()].iter().position(|b| *b == first)?;
        if haystack[at..].starts_with(needle) {
            return Some(at);
        }
        from = at + 1;
    }
    None
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum State {
    /// Leyendo una parte (o el preámbulo, antes de la primera)
    Body,
    /// Justo después de un delimitador
    Delimiter,
    Done,
}

pub struct Multipart<R> {
    inner: R,
    buf: Vec<u8>,
    pos: usize,
    /// Bytes desde `pos` en los que ya se sabe que no empieza ningún delimitador
    clean: usize,
    /// "\r\n--" + boundary
    delimiter: Vec<u8>,
    state: State,
}

impl<R: Read> Multipart<R> {
    pub fn new(inner: R, boundary: &str) -> Self {
        // El primer delimitador puede no llevar el \r\n delante (lo normal en los navegadores):
        // se empieza con uno, como si el preámbulo estuviera vacío
        Multipart { inner, buf: b"\r\n".to_vec(), pos: 0, clean: 0, delimiter: format!("\r\n--{boundary}").into_bytes(), state: State::Body }
    }

    fn available(&self) -> &[u8] {
        &self.buf[self.pos..]
    }

    /// Lee más del cuerpo. false al llegar al final
    fn fill(&mut self) -> io::Result<bool> {
        if self.pos > 0 {
            self.buf.drain(..self.pos);
            self.pos = 0;
        }
        let old = self.buf.len();
        self.buf.resize(old + CHUNK, 0);
        loop {
            match self.inner.read(&mut self.buf[old..]) {
                Ok(n) => {
                    self.buf.truncate(old + n);
                    return Ok(n > 0);
                }
                Err(err) if err.kind() == io::ErrorKind::Interrupted => {}
                Err(err) => {
                    self.buf.truncate(old);
                    return Err(err);
                }
            }
        }
    }

    /// Al menos `n` bytes disponibles (error si el cuerpo se corta antes)
    fn ensure(&mut self, n: usize) -> io::Result<()> {
        while self.available().len() < n {
            if !self.fill()? {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "el formulario se cortó"));
            }
        }
        Ok(())
    }

    /// La siguiente parte (descarta lo que quede de la anterior). None al terminar
    pub fn next_part(&mut self) -> io::Result<Option<Part>> {
        if self.state == State::Body {
            io::copy(&mut self.body(), &mut io::sink())?;
        }
        if self.state == State::Done {
            return Ok(None);
        }

        // Tras el delimitador: "--" (fin) o "\r\n" y las cabeceras de la parte
        self.ensure(2)?;
        if self.available().starts_with(b"--") {
            self.state = State::Done;
            return Ok(None);
        }
        // Relleno permitido antes del salto de línea (RFC 2046)
        loop {
            self.ensure(1)?;
            match self.available()[0] {
                b' ' | b'\t' => self.pos += 1,
                _ => break,
            }
        }
        self.ensure(2)?;
        if !self.available().starts_with(b"\r\n") {
            return Err(invalid("falta el salto de línea tras el delimitador"));
        }
        self.pos += 2;

        // Una parte sin cabeceras empieza directamente con la línea en blanco
        let head_end = loop {
            if self.available().starts_with(b"\r\n") {
                break 0;
            }
            if let Some(at) = find(self.available(), b"\r\n\r\n") {
                break at + 2;
            }
            if self.available().len() > MAX_HEAD {
                return Err(invalid("cabeceras de la parte demasiado largas"));
            }
            if !self.fill()? {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "el formulario se cortó"));
            }
        };
        let part = parse_head(&self.available()[..head_end]);
        self.pos += head_end + 2;
        self.state = State::Body;
        self.clean = 0;
        Ok(Some(part))
    }

    /// Contenido de la parte actual, hasta el siguiente delimitador
    pub fn body(&mut self) -> Body<'_, R> {
        Body(self)
    }
}

pub struct Body<'a, R>(&'a mut Multipart<R>);

impl<R: Read> Read for Body<'_, R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let m = &mut *self.0;
        if m.state != State::Body || out.is_empty() {
            return Ok(0);
        }
        loop {
            if m.clean > 0 {
                let n = m.clean.min(out.len());
                out[..n].copy_from_slice(&m.buf[m.pos..m.pos + n]);
                m.pos += n;
                m.clean -= n;
                return Ok(n);
            }
            let delimiter_len = m.delimiter.len();
            match find(m.available(), &m.delimiter) {
                Some(0) => {
                    m.pos += delimiter_len;
                    m.state = State::Delimiter;
                    return Ok(0);
                }
                Some(at) => m.clean = at,
                None => {
                    // El final puede ser el comienzo de un delimitador partido entre dos lecturas
                    m.clean = m.available().len().saturating_sub(delimiter_len - 1);
                    if m.clean == 0 && !m.fill()? {
                        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "el formulario se cortó"));
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Entrega el cuerpo de pocos bytes en pocos bytes: los delimitadores quedan partidos
    struct Trickle<'a>(&'a [u8], usize);

    impl Read for Trickle<'_> {
        fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
            let n = self.1.min(out.len()).min(self.0.len());
            out[..n].copy_from_slice(&self.0[..n]);
            self.0 = &self.0[n..];
            Ok(n)
        }
    }

    fn collect(body: &[u8], boundary: &str, step: usize) -> io::Result<Vec<(Part, Vec<u8>)>> {
        let mut multipart = Multipart::new(Trickle(body, step), boundary);
        let mut parts = Vec::new();
        while let Some(part) = multipart.next_part()? {
            let mut content = Vec::new();
            multipart.body().read_to_end(&mut content)?;
            parts.push((part, content));
        }
        Ok(parts)
    }

    #[test]
    fn boundaries() {
        assert_eq!(boundary("multipart/form-data; boundary=abc123").as_deref(), Some("abc123"));
        assert_eq!(boundary("Multipart/Form-Data;boundary=\"a b;c\"").as_deref(), Some("a b;c"));
        assert_eq!(boundary("multipart/form-data; charset=utf-8; boundary=x").as_deref(), Some("x"));
        assert_eq!(boundary("multipart/mixed; boundary=x"), None);
        assert_eq!(boundary("image/png"), None);
        assert_eq!(boundary("multipart/form-data"), None);
        assert_eq!(boundary(&format!("multipart/form-data; boundary={}", "x".repeat(71))), None);
    }

    #[test]
    fn heads() {
        let part = parse_head(b"Content-Disposition: form-data; name=\"files[]\"; filename=\"IMG \\\"1\\\".jpg\"\r\nContent-Type: image/jpeg");
        assert_eq!(part, Part { name: "files[]".into(), filename: Some("IMG \"1\".jpg".into()), content_type: Some("image/jpeg".into()) });
        let part = parse_head("content-disposition: form-data; name=f; filename=\"cafe.jpg\"; filename*=UTF-8''caf%C3%A9.jpg".as_bytes());
        assert_eq!(part.filename.as_deref(), Some("café.jpg"));
        // UTF-8 sin codificar, como lo mandan HTTP Shortcuts y los navegadores
        let part = parse_head("Content-Disposition: form-data; name=\"f\"; filename=\"ñandú.png\"".as_bytes());
        assert_eq!(part.filename.as_deref(), Some("ñandú.png"));
        assert_eq!(parse_head(b"Content-Disposition: form-data; name=\"texto\"").filename, None);
    }

    #[test]
    fn parts() {
        let png = [0x89u8, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', b'\r', b'\n', b'-', b'-', 0, 1, 2];
        // Como HTTP Shortcuts: \r\n antes del primer delimitador y dos archivos con el mismo nombre de campo
        let mut body = Vec::new();
        body.extend_from_slice(b"\r\n--XyZ\r\nContent-Disposition: form-data; name=\"files[]\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n");
        body.extend_from_slice(&png);
        body.extend_from_slice(b"\r\n--XyZ\r\nContent-Disposition: form-data; name=\"nota\"\r\n\r\nhola\r\n--XyZ\r\n");
        body.extend_from_slice(b"Content-Disposition: form-data; name=\"files[]\"; filename=\"b.png\"\r\nContent-Type: image/png\r\n\r\n");
        body.extend_from_slice(&png);
        body.extend_from_slice(b"\r\n--XyZ--\r\n");

        for step in [1, 2, 3, 7, 13, 64, 100_000] {
            let parts = collect(&body, "XyZ", step).unwrap();
            assert_eq!(parts.len(), 3, "step {step}");
            assert_eq!(parts[0].0.filename.as_deref(), Some("a.png"));
            assert_eq!(parts[0].1, png, "step {step}");
            assert_eq!((parts[1].0.name.as_str(), parts[1].1.as_slice()), ("nota", b"hola".as_slice()));
            assert_eq!(parts[2].0.filename.as_deref(), Some("b.png"));
            assert_eq!(parts[2].1, png);
        }

        // Como un navegador: sin \r\n delante; y una parte que no se lee no estorba a la siguiente
        let body = b"--b\r\nContent-Disposition: form-data; name=\"x\"; filename=\"x.bin\"\r\n\r\n0123456789\r\n--b\r\nContent-Disposition: form-data; name=\"y\"\r\n\r\nfin\r\n--b--";
        let mut multipart = Multipart::new(Trickle(body, 4), "b");
        assert_eq!(multipart.next_part().unwrap().unwrap().name, "x");
        let mut first = [0u8; 3];
        multipart.body().read_exact(&mut first).unwrap();
        assert_eq!(&first, b"012");
        assert_eq!(multipart.next_part().unwrap().unwrap().name, "y");
        let mut rest = String::new();
        multipart.body().read_to_string(&mut rest).unwrap();
        assert_eq!(rest, "fin");
        assert!(multipart.next_part().unwrap().is_none());
        assert!(multipart.next_part().unwrap().is_none());
    }

    #[test]
    fn broken_bodies() {
        // Se corta a mitad de una parte
        let body = b"--b\r\nContent-Disposition: form-data; name=\"x\"; filename=\"x.png\"\r\n\r\n0123";
        let mut multipart = Multipart::new(&body[..], "b");
        multipart.next_part().unwrap();
        assert!(multipart.body().read_to_end(&mut Vec::new()).is_err());
        // Sin ningún delimitador
        assert!(collect(b"no es un formulario", "b", 5).is_err());
        // Cabeceras infinitas
        let mut endless = b"--b\r\nX: ".to_vec();
        endless.extend(std::iter::repeat_n(b'a', MAX_HEAD * 3));
        assert!(collect(&endless, "b", 4096).is_err());
    }
}
