/**
 * My Dock · Suscripciones y paquetes desde Gmail
 *
 * Busca en tu Gmail los correos de tus suscripciones (recibos, «se renovará el…», cambios de
 * precio, fin de la prueba gratis, cancelaciones) y los de tus compras en Mercado Libre y Amazon
 * (compra confirmada, enviado, en reparto, entregado, retrasos), y se los manda al dock por
 * internet con la Edge Function dock-send de tu proyecto de Supabase. El dock los entiende
 * (src/lib/subscription-email.ts y src/lib/package-email.ts) y actualiza Configuración ›
 * Tarjetas del centro y Configuración › Paquetes.
 *
 * Corre en tu cuenta de Google (script.google.com), aunque la PC esté apagada. De cada correo solo
 * manda el remitente, la fecha, el asunto y las frases con montos, fechas o palabras clave (máx. 300
 * caracteres); el resto del correo no sale de Google. De una compra manda además el nombre del
 * producto y, en lugar del número de pedido, una clave que no lo revela (para juntar los correos de
 * un mismo pedido); de Mercado Libre, también los últimos 4 del número de la compra, para que el dock
 * la encuentre en tu lista de compras. Los números largos (pedidos, guías, teléfonos) van tapados
 * salvo los últimos 4.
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
 *   5. Opcional: `importarHistorial` manda lo de los últimos 60 días, para descubrir tus
 *      suscripciones (de las compras, solo las de las últimas 2 semanas).
 *
 * ¿Ya tenías la versión anterior (solo suscripciones)? Borra lo que hay en el editor, pega esta
 * y guarda: el disparador de cada hora sigue igual.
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

// Las tiendas: sus correos de pedidos y envíos van al dock como paquetes (origen «Paquetes»)
const TIENDAS = ['mercadolibre.com.mx', 'mercadolibre.com', 'amazon.com.mx', 'amazon.com'];
// Es de un paquete si el asunto habla del pedido o del envío…
const ENVIO = /(pedido|compra|envi[oa]|enviado|paquete|entreg|reparto|en camino|llega|recog|retir|cancel|retras|demora|guia|rastre|order|ship|deliver|arriv|package|out for)/i;
// …y no de una membresía (eso es una suscripción), de tus ventas, de calificar, de preguntas o de ofertas
const NO_ENVIO = /(vendiste|tu venta|nueva venta|despacha|tu comprador|you sold|prime video|membresia|suscripcion|meli\+|nivel 6|kindle unlimited|audible|amazon music|subscription|membership|califica|opina|que te parecio|que tal te fue|pregunta|respuesta|oferta|descuento|cupon|promo|rate your|write a review|review your|question)/i;
// De las compras solo las de las últimas 2 semanas (al importar el historial)
const DIAS_PAQUETES = 14;

// Solo pasan los correos que hablan de esto, y de ellos solo estas frases
const CLAVE = /(suscrip|membres|renov|prueba|recibo|factura|cobr|cargo|pago|precio|tarifa|plan\b|total|importe|próxim|proxim|vence|termina|finaliza|cancel|subscription|membership|renew|trial|receipt|invoice|payment|price|charge)/i;
const DINERO = /(US\$|USD|MXN|\$)\s?\d|\d[\d,]*\.\d{2}\s?(MXN|USD)/i;
const CORREO = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
// De un envío: cuándo llega, quién lo lleva, en qué va y qué pasó (sin acentos)
const CLAVE_ENVIO = /(llega|llegar|entreg|reparto|camino|envi|paquete|viaja|transportista|estafeta|dhl|fedex|\bups\b|redpack|paquetexpress|99 ?minutos|j&t|imile|ivoy|sendex|correos de mexico|castores|tresguerras|guia|rastreo|seguimiento|parada|recib|recog|retir|intento|motivo|nadie|cerrado|retras|demora|cancel|prepar|confirm|hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|alguien|presente|puerta|buzon|recepcion|porton|cochera|se dejo|dejamos|left (at|in|on)|front door|porch|mailroom|mailbox|arriv|deliver|ship|carrier|tracking|stops?\b|attempt|pick ?up|today|tomorrow|delay)/i;
const DIA = /\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo|hoy|manana|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)\b/i;
const HORA = /\b\d{1,2}(:\d{2})?\s*(a\.?\s?m\.?|p\.?\s?m\.?|hrs?\b|horas)|\b\d{1,2}:\d{2}\b/i;
// Relleno: quién lo vende, «te avisaremos cuando…»
const RELLENO = /^(vendido|sold by|ships from)|\bte (avisaremos|notificaremos|enviaremos un correo)\b|\bwe'?ll (let you know|notify|email)\b/i;
// La línea de tu dirección no sale de Google
const DIRECCION = /(direcci[oó]n de (entrega|env[ií]o)|\bcalle\b|\bcol\.|\bcolonia\b|c\.\s?p\.|\bcp\s?\d|\bav(enida|\.)\s|\bint(erior|\.)\s?\d|\bext(erior|\.)\s?\d|shipping address|ship to)/i;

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
  procesar_(2, 40);
}

/** Una vez: los últimos 60 días */
function importarHistorial() {
  procesar_(60, 100);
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
  const desdePaquetes = Utilities.formatDate(new Date(Date.now() - DIAS_PAQUETES * 86400000), zona, 'yyyy-MM-dd');
  let enviados = 0;

  // Los de los servicios y, en otras búsquedas para que no se coman el límite, los de las tiendas
  // y los reenviados
  const mensajes = [];
  [
    filtro + '(from:(' + REMITENTES.join(' OR ') + ') OR subject:(' + ASUNTOS.join(' OR ') + '))',
    filtro + 'from:(' + TIENDAS.join(' OR ') + ')',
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
  // Del más viejo al más nuevo: si hay un recibo y luego un cambio de precio (o un «enviado» y
  // luego un «entregado»), en ese orden
  mensajes.sort(function (a, b) { return a.getDate() - b.getDate(); });

  for (let i = 0; i < mensajes.length && enviados < maximo; i++) {
    const m = mensajes[i];
    const recibido = Utilities.formatDate(m.getDate(), zona, 'yyyy-MM-dd HH:mm');
    const correo = interpretar_(m.getFrom(), m.getSubject() || '', texto_(m), recibido);
    if (!correo || (correo.origen === 'Paquetes' && correo.fecha < desdePaquetes)) {
      vistos.push(m.getId());
      continue;
    }
    const codigo = enviar_(correo.titulo, correo.mensaje, correo.origen);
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

function conocido_(dominio) {
  return REMITENTES.indexOf(dominio) >= 0 || TIENDAS.indexOf(dominio) >= 0;
}

/** El asunto de un correo de una tienda habla de un pedido o un envío (no de una membresía) */
function esEnvio_(asunto) {
  const a = sinAcentos_(asunto).toLowerCase();
  return ENVIO.test(a) && !NO_ENVIO.test(a);
}

/**
 * Lo que se manda de un correo ({ titulo, mensaje, origen, fecha }), o null si no es de una
 * suscripción ni de una compra. `recibido`: 'yyyy-MM-dd HH:mm'. Si llegó reenviado, el remitente,
 * el asunto, la fecha y el texto son los del correo original
 */
function interpretar_(from, asunto, texto, recibido) {
  let de = remitente_(from);
  let fecha = recibido;
  if (REENVIO.test(asunto) && !conocido_(de.dominio)) {
    const original = reenviado_(texto);
    // Sin la cabecera del original no se sabe de qué servicio es
    if (!original) return null;
    de = remitente_(original.de);
    asunto = original.asunto || asunto;
    texto = original.cuerpo;
    if (original.fecha && original.fecha <= recibido.slice(0, 10)) {
      // La hora del original o, si es del mismo día, la de llegada
      fecha = original.fecha + ' ' + (original.hora || (original.fecha === recibido.slice(0, 10) ? recibido.slice(11) : '12:00'));
    }
    // Cualquier correo reenviado pasa por la búsqueda: solo los de suscripciones y tiendas
    if (!conocido_(de.dominio) && !ASUNTO.test(sinAcentos_(asunto))) return null;
  }
  asunto = asunto.replace(PREFIJOS, '').trim();
  if (TIENDAS.indexOf(de.dominio) >= 0 && esEnvio_(asunto)) return paquete_(de, fecha, asunto, texto);
  if (!CLAVE.test(asunto + ' ' + texto)) return null;
  const cabecera = '[' + de.dominio + '|' + fecha.slice(0, 10) + '|' + de.nombre + '] ';
  return { titulo: asunto.slice(0, 80), mensaje: (cabecera + extracto_(texto)).slice(0, 300), origen: 'Correo', fecha: fecha.slice(0, 10) };
}

/**
 * El correo de una compra: [dominio|fecha hora|remitente|clave|compra] Producto: … · las frases del
 * envío. La clave sale del número de pedido (no lo revela); «compra», solo de Mercado Libre, son los
 * últimos 4 de ese número (el dock encuentra con ellos la compra en tu lista). Los números largos van
 * tapados
 */
function paquete_(de, fecha, asunto, texto) {
  const numero = numeroDe_(asunto + '\n' + texto);
  const clave = numero ? claveDe_(numero) : '';
  const compra = numero && de.dominio.indexOf('mercadolibre.') === 0 && /^\d+$/.test(numero) ? '|' + numero.slice(-4) : '';
  const producto = productoDe_(asunto, texto);
  const cabecera = '[' + de.dominio + '|' + fecha + '|' + de.nombre + '|' + clave + compra + '] ';
  const espacio = 300 - cabecera.length - (producto ? producto.length + 13 : 0);
  const cuerpo = (producto ? 'Producto: ' + producto + ' · ' : '') + extractoEnvio_(texto, espacio);
  return { titulo: tapar_(asunto).slice(0, 80), mensaje: (cabecera + tapar_(cuerpo)).slice(0, 300), origen: 'Paquetes', fecha: fecha.slice(0, 10) };
}

/** El número de pedido (Amazon: 702-1234567-1234567; Mercado Libre: #2000004567891234, o el de la página de la compra en un enlace); '' si no lo dice */
function numeroDe_(texto) {
  const m = texto.match(/\b([A-Z\d]\d{2}-\d{7}-\d{7})\b/i)
    || texto.match(/(?:compra|pedido|orden|order|venta|pack)\s*(?:n[uú]mero|no\.?|nro\.?|n°|#|id)?\s*:?\s*#?\s*(\d{10,20})\b/i)
    || texto.match(/#\s?(\d{10,20})\b/)
    || texto.match(/\/(?:my-purchases|my_purchases|purchases)\/(\d{10,20})\b/i);
  return m ? m[1].toUpperCase() : '';
}

/** El número de pedido como una clave corta que no lo revela */
function claveDe_(numero) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal_() + numero);
  return bytes.slice(0, 5).map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** Una sal al azar de esta instalación (para que la clave no se pueda adivinar desde el número) */
function sal_() {
  const props = PropertiesService.getScriptProperties();
  let sal = props.getProperty('SAL');
  if (!sal) {
    sal = Utilities.getUuid();
    props.setProperty('SAL', sal);
  }
  return sal;
}

/** «Guía 1Z999AA10123456784» → «Guía •6784»: los números largos (6 dígitos seguidos o más), salvo los últimos 4 */
function tapar_(texto) {
  return texto.replace(/[A-Za-z\d][A-Za-z\d-]{6,}[A-Za-z\d]/g, function (t) {
    return /\d{6}/.test(t) ? '•' + t.replace(/-/g, '').slice(-4).toUpperCase() : t;
  });
}

const CANTIDAD = /^((cantidad|cant\.?|unidades?|qty|quantity)\s*:?\s*\d+|\d+\s*(unidad(es)?|u\.|pzas?\.?|piezas?)\b|(\$|mx\$|us\$)\s?\d)/i;
const NO_PRODUCTO = /^(tus?|your|el|la|los|las|hola|hi|gracias|thanks|pedido|compra|order|env[ií]o|entrega|total|subtotal|precio|cantidad|llega|mercado ?libre|amazon|vendido|sold|ver|view|rastrear|track|detalles?|details?)\b/i;

/**
 * El nombre del producto: el del asunto (Amazon lo pone entre comillas o tras «Enviado:»), una
 * etiqueta («Producto: …») o la línea de arriba de la cantidad o el precio
 */
function productoDe_(asunto, texto) {
  const m = asunto.match(/["“«]([^"”»]{2,140})["”»]/)
    || asunto.match(/^(?:enviado|entregado|pedido|en reparto|llega hoy|ordered|shipped|delivered|out for delivery|arriving(?: today)?)\s*:\s*(.{3,140})$/i)
    || texto.match(/^\s*(?:producto|art[ií]culo|item|product)s?\s*:\s*(.{3,100})$/im)
    // Mercado Libre: «Compraste Teclado mecánico», «Tu compra de Teclado mecánico ya va en camino»
    || (asunto + '\n' + texto).match(/(?:compraste|tu compra de|pediste)\s+(.{3,100}?)(?=\s+(?:est[aá]|ya|fue|ha|se|llega|lleg[oó]|va|y)\b|\s*[!¡.?\n]|$)/im);
  if (m) {
    const nombre = limpiarProducto_(m[1]);
    if (nombre) return nombre;
  }
  const lineas = texto.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  for (let i = 1; i < lineas.length; i++) {
    if (!CANTIDAD.test(lineas[i])) continue;
    const previa = lineas[i - 1];
    if (previa.length > 100 || /[:?]$/.test(previa) || /\b(llega|entreg|envi|paquete|pedido|compra|total)/i.test(sinAcentos_(previa))) continue;
    const nombre = limpiarProducto_(previa);
    if (nombre) return nombre;
  }
  return '';
}

function limpiarProducto_(texto) {
  const nombre = texto
    .replace(/\s*(?:y|and)\s+\d+\s+(?:art[ií]culos?|productos?|items?|more items?)(?:\s+m[aá]s)?.*$/i, '')
    .replace(/\s*(?:\$|mx\$|us\$)\s?[\d,.]+.*$/i, '')
    .replace(/^\d+\s*x\s+/i, '')
    .replace(/(\.{3}|…)$/, '')
    .replace(/[|\]·]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (nombre.length < 3 || !/[a-záéíóúñü]{2}/i.test(nombre) || NO_PRODUCTO.test(sinAcentos_(nombre))) return '';
  return nombre.slice(0, 90);
}

/** Las frases del envío: primero las que tienen fechas u horas y, si cabe, las demás que hablan de él */
function extractoEnvio_(texto, maximo) {
  // Las frases acaban en un salto de línea o en un punto seguido de mayúscula (no en «2:00 p. m. y…»)
  const frases = texto.replace(new RegExp(CORREO.source, 'g'), ' ').split(/\n+|(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¡¿])/)
    .map(function (f) { return f.replace(/[·|]/g, ' ').trim(); })
    .filter(function (f) { return f.length >= 4 && f.length <= 400 && !DIRECCION.test(f) && !RELLENO.test(f); })
    .map(function (f) { return f.length > 140 ? f.slice(0, 140) + '…' : f; });
  const elegidas = {};
  let largo = 0;
  [
    function (f) { return CLAVE_ENVIO.test(sinAcentos_(f)) && (FECHA.test(f) || DIA.test(sinAcentos_(f)) || HORA.test(f)); },
    function (f) { return CLAVE_ENVIO.test(sinAcentos_(f)); },
  ].forEach(function (importa) {
    frases.forEach(function (f, i) {
      if (elegidas[i] || !importa(f) || largo + f.length + 3 > maximo) return;
      elegidas[i] = true;
      largo += f.length + 3;
    });
  });
  return frases.filter(function (f, i) { return elegidas[i]; }).join(' · ');
}

/**
 * La cabecera que el reenvío pone sobre el correo original (Outlook, Gmail, iPhone):
 *   De: Netflix <info@mailer.netflix.com>
 *   Enviado: viernes, 20 de diciembre de 2026 10:15
 *   Para: …
 *   Asunto: Tu recibo de Netflix
 * → { de, asunto, fecha: 'yyyy-MM-dd' o '', hora: 'HH:mm' o '', cuerpo: el texto que sigue }, o
 * null si no la hay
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
    return { de: campos.de, asunto: campos.asunto, fecha: fechaDe_(campos.fecha || ''), hora: horaDe_(campos.fecha || ''), cuerpo: lineas.slice(fin).join('\n') };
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

/** «… 2026 10:15», «… at 3:05 PM», «… 15:05:12» → '10:15', '15:05' ('' si no la dice) */
function horaDe_(valor) {
  const h = valor.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/i);
  if (!h) return '';
  let horas = +h[1];
  const pm = h[3] && /p/i.test(h[3]);
  if (h[3] && horas === 12) horas = pm ? 12 : 0;
  else if (pm) horas += 12;
  if (horas > 23 || +h[2] > 59) return '';
  return ('0' + horas).slice(-2) + ':' + h[2];
}

function enviar_(titulo, mensaje, origen) {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('DOCK_URL');
  const token = props.getProperty('DOCK_TOKEN');
  if (!url || !token) throw new Error('Faltan DOCK_URL o DOCK_TOKEN en Propiedades del script');
  const respuesta = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ title: titulo, message: mensaje, source: origen || 'Correo', variant: 'info' }),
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
