/**
 * My Dock · Suscripciones desde Gmail
 *
 * Busca en tu Gmail los correos de tus suscripciones (recibos, «se renovará el…», cambios de
 * precio, fin de la prueba gratis, cancelaciones) y se los manda al dock por internet con la
 * Edge Function dock-send de tu proyecto de Supabase. El dock los entiende
 * (src/lib/subscription-email.ts) y actualiza Configuración › Suscripciones.
 *
 * Corre en tu cuenta de Google (script.google.com), aunque la PC esté apagada. De cada correo solo
 * manda el remitente, la fecha, el asunto y las frases con montos o palabras clave (máx. 300
 * caracteres); el resto del correo no sale de Google.
 *
 * También lee los que te llegan reenviados desde otra cuenta (una regla de Outlook que reenvía a
 * tu Gmail, «RV:», «FW:» o «Fwd:»): usa el remitente, el asunto y la fecha del correo original.
 *
 * Instalación (detalles en el README, «Suscripciones desde el correo»):
 *   1. script.google.com › Nuevo proyecto › pega este archivo.
 *   2. Configuración del proyecto (engrane) › Propiedades del script:
 *        DOCK_URL    https://<proyecto>.supabase.co/functions/v1/dock-send
 *        DOCK_TOKEN  tu DOCK_SEND_TOKEN (el mismo de la app del teléfono)
 *   3. Ejecuta `probarConexion` (la primera vez pide permiso para leer Gmail y conectarse fuera).
 *   4. Ejecuta `instalar`: revisa el correo cada hora.
 *   5. Opcional: `importarHistorial` manda lo de los últimos 60 días, para descubrir tus suscripciones.
 */

// Remitentes de suscripciones conocidos (además, cualquier correo con estas palabras en el asunto)
const REMITENTES = [
  'netflix.com', 'spotify.com', 'disneyplus.com', 'max.com', 'hbomax.com', 'primevideo.com', 'amazon.com.mx',
  'apple.com', 'youtube.com', 'google.com', 'xbox.com', 'microsoft.com', 'playstation.com', 'sony.com',
  'nintendo.com', 'crunchyroll.com', 'paramountplus.com', 'vix.com', 'openai.com', 'anthropic.com',
  'github.com', 'adobe.com', 'canva.com', 'notion.so', 'dropbox.com', 'duolingo.com', 'mercadolibre.com.mx',
  'rappi.com', 'uber.com', 'smartfit.com.mx',
];
const ASUNTOS = [
  'suscripción', 'suscripcion', 'membresía', 'membresia', 'renovación', 'renovacion', 'renovará', '"prueba gratis"',
  '"periodo de prueba"', 'recibo', 'subscription', 'renewal', 'receipt', '"free trial"', '"nuevo precio"',
];

// Solo pasan los correos que hablan de esto, y de ellos solo estas frases
const CLAVE = /(suscrip|membres|renov|prueba|recibo|factura|cobr|cargo|pago|precio|tarifa|plan\b|total|importe|próxim|proxim|vence|termina|finaliza|cancel|subscription|membership|renew|trial|receipt|invoice|payment|price|charge)/i;
const DINERO = /(US\$|USD|MXN|\$)\s?\d|\d[\d,]*\.\d{2}\s?(MXN|USD)/i;
const CORREO = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

// Reenviados: «RV:» (Outlook en español), «FW:» (en inglés), «Fwd:» (Gmail, iPhone)
const REENVIO = /^\s*(rv|fw|fwd)\s*:/i;
const PREFIJOS = /^\s*((rv|fw|fwd|re)\s*:\s*)+/i;
// Las líneas de la cabecera que el reenvío pone sobre el original («De: …», «*Asunto:* …»)
const CAMPO = /^[\s>*]*(de|from|enviado(?: el)?|sent|fecha|date|para|to|cc|cco|bcc|asunto|subject|importancia|importance)[\s*]*:[\s*]*(.*)$/i;
const CAMPOS = { de: 'de', from: 'de', enviado: 'fecha', 'enviado el': 'fecha', sent: 'fecha', fecha: 'fecha', date: 'fecha', asunto: 'asunto', subject: 'asunto' };
const MESES = { ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12 };
const ASUNTO = new RegExp(ASUNTOS.map(function (a) { return sinAcentos_(a.replace(/"/g, '')); }).join('|'), 'i');

const MAX_EXTRACTO = 240;
const MAX_VISTOS = 400;

/** Cada hora (lo pone `instalar`) */
function revisarCorreo() {
  procesar_(2, 25);
}

/** Una vez: los últimos 60 días */
function importarHistorial() {
  procesar_(60, 60);
}

/** Revisa el correo cada hora */
function instalar() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'revisarCorreo'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('revisarCorreo').timeBased().everyHours(1).create();
  console.log('Listo: revisará el correo cada hora.');
}

/** Quita la revisión automática */
function desinstalar() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'revisarCorreo'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  console.log('Ya no revisará el correo.');
}

/** Manda un aviso de prueba (sale en el historial del dock, origen «Correo») */
function probarConexion() {
  const hoy = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const codigo = enviar_('Prueba de conexión', '[mydock|' + hoy + '|My Dock] El script de Gmail puede enviar al dock.');
  console.log(codigo === 202 ? 'Conexión correcta: mira el historial del dock.' : 'Algo falló (código ' + codigo + '). Revisa DOCK_URL y DOCK_TOKEN.');
}

function procesar_(dias, maximo) {
  const props = PropertiesService.getScriptProperties();
  const vistos = JSON.parse(props.getProperty('VISTOS') || '[]');
  const yaVisto = {};
  vistos.forEach(function (id) { yaVisto[id] = true; });

  const filtro = '-category:promotions -category:social newer_than:' + dias + 'd ';
  const limite = new Date(Date.now() - dias * 86400000);
  const zona = Session.getScriptTimeZone();
  let enviados = 0;

  // Los de los servicios y, en otra búsqueda para que no se coman el límite, los reenviados
  const mensajes = [];
  [
    filtro + '(from:(' + REMITENTES.join(' OR ') + ') OR subject:(' + ASUNTOS.join(' OR ') + '))',
    filtro + 'subject:(RV OR FW OR Fwd)',
  ].forEach(function (consulta) {
    GmailApp.search(consulta, 0, 50).forEach(function (hilo) {
      hilo.getMessages().forEach(function (m) {
        if (m.getDate() < limite || yaVisto[m.getId()]) return;
        yaVisto[m.getId()] = true;
        mensajes.push(m);
      });
    });
  });
  // Del más viejo al más nuevo: si hay un recibo y luego un cambio de precio, en ese orden
  mensajes.sort(function (a, b) { return a.getDate() - b.getDate(); });

  for (let i = 0; i < mensajes.length && enviados < maximo; i++) {
    const m = mensajes[i];
    const recibido = Utilities.formatDate(m.getDate(), zona, 'yyyy-MM-dd');
    const correo = interpretar_(m.getFrom(), m.getSubject() || '', texto_(m), recibido);
    if (!correo) {
      vistos.push(m.getId());
      continue;
    }
    const codigo = enviar_(correo.titulo, correo.mensaje);
    if (codigo === 401) throw new Error('DOCK_TOKEN no es válido');
    if (codigo !== 202) {
      console.warn('No se pudo enviar «' + correo.titulo + '» (código ' + codigo + '): se reintenta la próxima vez');
      break;
    }
    vistos.push(m.getId());
    enviados++;
  }

  props.setProperty('VISTOS', JSON.stringify(vistos.slice(-MAX_VISTOS)));
  console.log('Enviados: ' + enviados + ' de ' + mensajes.length + ' correos nuevos.');
}

/**
 * Lo que se manda de un correo ({ titulo, mensaje }), o null si no es de una suscripción. Si llegó
 * reenviado, el remitente, el asunto, la fecha y el texto son los del correo original
 */
function interpretar_(from, asunto, texto, recibido) {
  let de = remitente_(from);
  let fecha = recibido;
  if (REENVIO.test(asunto) && REMITENTES.indexOf(de.dominio) < 0) {
    const original = reenviado_(texto);
    // Sin la cabecera del original no se sabe de qué servicio es
    if (!original) return null;
    de = remitente_(original.de);
    asunto = original.asunto || asunto;
    texto = original.cuerpo;
    if (original.fecha && original.fecha <= recibido) fecha = original.fecha;
    // Cualquier correo reenviado pasa por la búsqueda: solo los de suscripciones
    if (REMITENTES.indexOf(de.dominio) < 0 && !ASUNTO.test(sinAcentos_(asunto))) return null;
  }
  asunto = asunto.replace(PREFIJOS, '').trim();
  if (!CLAVE.test(asunto + ' ' + texto)) return null;
  const cabecera = '[' + de.dominio + '|' + fecha + '|' + de.nombre + '] ';
  return { titulo: asunto.slice(0, 80), mensaje: (cabecera + extracto_(texto)).slice(0, 300) };
}

/**
 * La cabecera que el reenvío pone sobre el correo original (Outlook, Gmail, iPhone):
 *   De: Netflix <info@mailer.netflix.com>
 *   Enviado: viernes, 20 de diciembre de 2026 10:15
 *   Para: …
 *   Asunto: Tu recibo de Netflix
 * → { de, asunto, fecha: 'yyyy-MM-dd' o '', cuerpo: el texto que sigue }, o null si no la hay
 */
function reenviado_(texto) {
  const lineas = texto.split('\n');
  for (let i = 0; i < lineas.length; i++) {
    const inicio = campo_(lineas[i]);
    if (!inicio || inicio.clave !== 'de') continue;
    // Un nombre largo deja la dirección en la línea siguiente
    const siguiente = lineas[i + 1] || '';
    const de = CORREO.test(inicio.valor) ? inicio.valor
      : !campo_(siguiente) && CORREO.test(siguiente) ? inicio.valor + ' ' + siguiente.trim() : '';
    if (!de) continue;
    const campos = { de: de };
    let fin = i + 1;
    let otras = 0;
    for (let j = i + 1; j < lineas.length && j <= i + 10; j++) {
      const c = campo_(lineas[j]);
      if (c) {
        if (!(c.clave in campos)) campos[c.clave] = c.valor;
        fin = j + 1;
        otras = 0;
      } else if (!lineas[j].trim()) {
        if ('asunto' in campos) break;   // la línea en blanco tras la cabecera
      } else if (++otras > 1) {
        break;                            // una línea partida (el remitente largo) sí cabe
      }
    }
    if (!('asunto' in campos)) continue;
    return { de: campos.de, asunto: campos.asunto, fecha: fechaDe_(campos.fecha || ''), cuerpo: lineas.slice(fin).join('\n') };
  }
  return null;
}

function campo_(linea) {
  const c = linea.match(CAMPO);
  return c ? { clave: CAMPOS[c[1].toLowerCase()] || 'otro', valor: c[2].replace(/\*+$/, '').trim() } : null;
}

/** «viernes, 20 de diciembre de 2026 10:15», «vie, 20 dic 2026», «Fri, Dec 20, 2026» → '2026-12-20' */
function fechaDe_(valor) {
  let f = valor.match(/(\d{4})-(\d{2})-(\d{2})/);
  let a, m, d;
  if (f) {
    a = +f[1]; m = +f[2]; d = +f[3];
  } else if ((f = valor.match(/(\d{1,2})\s+(?:de\s+)?([a-záéíóú]{3,})\.?,?\s+(?:de\s+)?(\d{4})/i))) {
    d = +f[1]; m = MESES[f[2].slice(0, 3).toLowerCase()]; a = +f[3];
  } else if ((f = valor.match(/([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/i))) {
    m = MESES[f[1].slice(0, 3).toLowerCase()]; d = +f[2]; a = +f[3];
  }
  if (!m || !d || new Date(a, m - 1, d).getDate() !== d) return '';
  return a + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}

function enviar_(titulo, mensaje) {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('DOCK_URL');
  const token = props.getProperty('DOCK_TOKEN');
  if (!url || !token) throw new Error('Faltan DOCK_URL o DOCK_TOKEN en Propiedades del script');
  const respuesta = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ title: titulo, message: mensaje, source: 'Correo', variant: 'info' }),
    muteHttpExceptions: true,
  });
  return respuesta.getResponseCode();
}

/**
 * «Netflix <info@mailer.netflix.com>» (o «Netflix [mailto:info@…]», como lo deja Outlook al
 * reenviar) → { nombre: 'Netflix', dominio: 'netflix.com' }
 */
function remitente_(from) {
  const correo = (from.match(CORREO) || [''])[0].toLowerCase();
  const partes = (correo.split('@')[1] || '').split('.');
  // netflix.com, pero mercadolibre.com.mx
  const n = partes.length >= 3 && partes[partes.length - 1].length === 2 && /^(com|co|org|net|gob|edu)$/.test(partes[partes.length - 2]) ? 3 : 2;
  const dominio = partes.slice(-n).join('.');
  const nombre = from.split(/<|\[|mailto:/i)[0].replace(/["'|\[\]*]/g, '').trim();
  // Sin nombre (solo la dirección): el dock lo saca del dominio
  return { nombre: nombre.indexOf('@') >= 0 ? '' : nombre.slice(0, 40), dominio: dominio.replace(/[|\]]/g, '') };
}

/** El texto del correo, con sus saltos de línea (la cabecera de un reenvío va por líneas) */
function texto_(m) {
  const plano = m.getPlainBody();
  if (plano) return limpiar_(plano);
  return limpiar_(m.getBody()
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

function limpiar_(texto) {
  return texto
    .replace(/\r\n?/g, '\n')
    .replace(/https?:\/\/\S+/g, ' ')        // enlaces fuera
    .replace(/[\u00a0\u200b-\u200d]/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

function sinAcentos_(texto) {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const FECHA = /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|\b\d{1,2}\s+(de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic|jan|apr|aug|dec)|(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d/i;

/**
 * Las frases que importan, en su orden, hasta MAX_EXTRACTO caracteres: primero las que tienen
 * montos o fechas y, si cabe, las que tienen palabras clave. Sin direcciones de correo
 */
function extracto_(texto) {
  const frases = texto.replace(new RegExp(CORREO.source, 'g'), ' ').split(/\n+|(?<=[.!?])\s+/)
    .map(function (f) { return f.trim(); })
    .filter(function (f) { return f.length >= 4 && f.length <= 400; })
    .map(function (f) { return f.length > 140 ? f.slice(0, 140) + '…' : f; });
  const elegidas = {};
  let largo = 0;
  [function (f) { return DINERO.test(f) || FECHA.test(f); }, function (f) { return CLAVE.test(f); }].forEach(function (importa) {
    frases.forEach(function (f, i) {
      if (elegidas[i] || !importa(f) || largo + f.length + 1 > MAX_EXTRACTO) return;
      elegidas[i] = true;
      largo += f.length + 1;
    });
  });
  return frases.filter(function (f, i) { return elegidas[i]; }).join(' ');
}
