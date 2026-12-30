import { addDays, formatTime, isoDate, parseDate, shortDate } from "@/lib/subscriptions";
import { MONTH, MONTHS, dates, plain, type Found } from "@/lib/email-text";

// Los correos de tus compras en Mercado Libre y Amazon: compra, envío, «llega hoy», entregado y
// problemas (no se pudo entregar, retraso, cancelación). Los busca en Gmail el mismo Apps Script
// que las suscripciones (scripts/apps-script/correo.gs) y los manda por dock-send con el origen
// «Paquetes» y un mensaje así:
//
//   [amazon.com.mx|2026-12-22 10:12|Amazon.com.mx|3f9c2a71] Producto: Audífonos inalámbricos · Llega: jueves, 24 de diciembre · Número de guía: •7731
//
// (dominio del remitente | fecha y hora del correo | remitente | clave del pedido | y, de Mercado
// Libre, los últimos 4 del número de la compra) y, después, el producto y las frases del envío. La
// clave es un resumen del número de pedido, nunca el número, y de la guía solo van los últimos 4. El
// asunto va de título. Aquí se entienden; lo demás se ignora.

export const PACKAGE_SOURCE = "Paquetes";

export type PackageStore = "mercadolibre" | "amazon";
/** ordered → shipped → out (en reparto, llega hoy) → delivered; problem y canceled, en cualquier momento */
export type PackageStatus = "ordered" | "shipped" | "out" | "delivered" | "problem" | "canceled";
export type PackageProblem = "failed" | "delayed" | "returned" | "issue";

/** «De 2:00 a 6:00 p. m.» = { from: "14:00", to: "18:00" }; «antes de las 9 p. m.» = { from: null, to: "21:00" } */
export interface DeliveryWindow {
    from: string | null;
    to: string;
}

export interface PackageEvent {
    store: PackageStore;
    storeName: string;
    /** El dominio de la tienda (amazon.com.mx): de ahí sale la página de tus compras */
    domain: string;
    /** El resumen del número de pedido que manda el script (nunca el número) */
    key: string | null;
    /** De Mercado Libre: los últimos 4 del número de la compra (del correo). Con ellos se encuentra en tu lista de compras */
    order: string | null;
    product: string | null;
    /** Cuántos artículos van («y 2 artículos más» = 3) */
    items: number | null;
    status: PackageStatus;
    problem: PackageProblem | null;
    reason: string | null;
    /** El día en que llega (el último del rango, o el del nuevo intento) */
    eta: string | null;
    /** «Llega entre el lunes 22 y el miércoles 24»: el 22 */
    etaFrom: string | null;
    window: DeliveryWindow | null;
    carrier: string | null;
    /** Los últimos 4 de la guía */
    tracking: string | null;
    /** Quién lo recibió o dónde lo dejaron */
    receivedBy: string | null;
    /** «Está a 3 paradas» */
    stops: number | null;
    minutes: number | null;
    /** Ya está cerca: con paradas, minutos o solo «el repartidor está cerca» */
    near: boolean;
    /** El repartidor ya está en tu puerta («¡Llegué! Estamos en la puerta») */
    door: boolean;
    /** La palabra clave (o el código) que le das al repartidor para recibirlo */
    deliveryKey: string | null;
    /** Alguien tiene que estar para recibirlo (firma, identificación, código de entrega) */
    attended: boolean;
    /** «Ya puedes recogerlo en…»: dónde */
    pickup: string | null;
    /** La hora del correo (ms) */
    at: number;
    receivedOn: string;
}

// --- Las tiendas -------------------------------------------------------------------------------------

const STORE_NAMES: Record<PackageStore, string> = { mercadolibre: "Mercado Libre", amazon: "Amazon" };

/** «e.mercadolibre.com.mx» → Mercado Libre en mercadolibre.com.mx. null si no es una de las tiendas */
export function storeOf(domain: string): { store: PackageStore; name: string; domain: string } | null {
    const m = domain.trim().toLowerCase().match(/(?:^|\.)((mercadolibre|amazon)\.com(?:\.mx)?)$/);
    if (!m) return null;
    const store = m[2] as PackageStore;
    return { store, name: STORE_NAMES[store], domain: m[1] };
}

/** La tienda en México, para un paquete que no llegó por correo (de un WhatsApp) */
export const storeHome = (store: PackageStore) => ({ name: STORE_NAMES[store], domain: store === "amazon" ? "amazon.com.mx" : "mercadolibre.com.mx" });

/** Tus compras en la página de la tienda (solo de los dominios de arriba) */
export function ordersUrl(store: PackageStore, domain: string): string {
    const base = storeOf(domain)?.domain ?? storeHome(store).domain;
    return store === "amazon" ? `https://www.${base}/gp/css/order-history` : `https://myaccount.${base}/my_purchases/list`;
}

// --- El mensaje del script -----------------------------------------------------------------------------

const HEADER = /^\[([^|\]]*)\|(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?\|([^|\]]*)(?:\|([a-z0-9]{0,16}))?(?:\|(\d{4}))?\]\s*/i;

/** Lo que manda el script: dominio, fecha y hora, remitente, clave, los últimos 4 de la compra y el extracto. null si no tiene esa forma */
export function splitPackageMessage(message: string): { domain: string; at: number; sender: string; key: string | null; order: string | null; text: string } | null {
    const m = message.match(HEADER);
    if (!m) return null;
    const [y, mo, d] = m[2].split("-").map(Number);
    const [h, mi] = (m[3] ?? "12:00").split(":").map(Number);
    const at = new Date(y, mo - 1, d, h, mi).getTime();
    if (Number.isNaN(at)) return null;
    return { domain: m[1].trim().toLowerCase(), at, sender: m[4].trim(), key: m[5]?.toLowerCase() || null, order: m[6] ?? null, text: message.slice(m[0].length) };
}

// --- Qué pasó con el envío ------------------------------------------------------------------------------

// Lo que no es un envío tuyo: tus ventas, las reseñas que piden, las devoluciones que tú pides
const SELLER = /\b(vendiste|tu venta|nueva venta|despacha tu|tu comprador|you sold)\b/;
const REVIEW = /\b(califica|calificar|opina|que te parecio|que tal te fue|valora tu|rate your|review your|write a review|how was your)\b/;
const RETURN = /\b(tu devolucion|devolucion (aprobada|solicitada|en proceso|registrada)|solicitaste (una )?devolucion|reembolso|refund|return (request|label|started|received)|your return)\b/;
// Que hable de algo tuyo: así no pasa la publicidad («Compra hoy y recíbelo mañana»)
const MINE = /\b((tus?|sus?) (compras?|pedidos?|paquetes?|envios?|entregas?|productos?|articulos?|ordenes|orden)|your (orders?|packages?|items?|delivery|deliveries|shipments?|purchases?))\b|^(enviado|entregado|pedido|en reparto|llega hoy|ordered|shipped|delivered|out for delivery|arriving)\b/;
// En un chat de la tienda o la paquetería también cuenta el repartidor («El repartidor está a 5 minutos»)
const CHAT_MINE = /\b((el|tu|su) (repartidor|mensajero|conductor|chofer)|your (driver|courier)|(a|de|en) tu domicilio)\b/;
// Lo que no cuenta para el estado: «Vendido y enviado por Amazon» (en la confirmación de la compra)
// y lo que todavía no pasa («te avisaremos cuando se haya enviado»)
const NOISE = /\b((vendido y )?enviad[oa] por amazon|vendido por|ships from|sold by)\b[^·|]{0,30}|\b(te (avisaremos|notificaremos|enviaremos un correo) )?(cuando|una vez que|en cuanto|apenas|when|once) [^.·|]{0,60}/g;

const CANCELED = /\b(cancelamos tu (compra|pedido)|tu (compra|pedido|orden) (fue|ha sido|se ha|se) cancelad[oa]|se cancelo tu (compra|pedido)|(compra|pedido|orden) cancelad[oa]|cancelacion de tu (compra|pedido)|(order|item)s? (was |were |has been |have been )?cancel+ed|^cancel+ed\b)/;
const RETURNED = /\b(devuelto al (remitente|vendedor)|(regresa|regresara|regresamos|volvera|vuelve) (al|a la) (vendedor|tienda|remitente)|en devolucion al (vendedor|remitente)|returned to (the )?(sender|seller)|return(ing)? to sender|being returned)\b/;
const FAILED = /\b(no (pudimos|fue posible|se pudo|logramos|hemos podido) entregar|no se (pudo|ha podido) (realizar la |hacer la )?entrega|intento de entrega|entrega (fallida|sin exito|no exitosa)|intentamos entregar|volveremos a (intentar|visitar)|lo intentaremos de nuevo|nuevo intento|delivery attempt|attempted delivery|(could not|couldn't|were unable to|was unable to) deliver|unable to deliver)\b/;
const ISSUE = /\b(problema con tu (envio|paquete|entrega|pedido|compra)|incidencia|direccion (incorrecta|incompleta|no encontrada)|no (encontramos|ubicamos|localizamos) (tu|el) domicilio|paquete (extraviado|perdido|danado|robado)|tuvimos un problema|(package|shipment) (was )?(lost|damaged)|delivery (problem|issue|exception)|address (problem|issue))\b/;
// «Entregamos tu paquete a Estafeta» es un envío, no una entrega
const HANDED = /\bentreg(amos|ado|ada|o)( tu (compra|paquete|pedido))? (al|a la|a) (transportista|paqueteria|empresa de (envios|paqueteria)|correo|mensajeria|estafeta|dhl|fedex|ups|redpack|paquetexpress)\b/;
// «Hoy entregamos tu compra» todavía no llegó (es «llega hoy»)
const DELIVERED = /\b((?<!\b(?:hoy|manana) (?:te |le )?)entregamos tu|(?<!\b(?:hoy|manana) )te entregamos|ya (tienes|recibiste) tu|(tu|el|su) (compra|paquete|pedido|envio) (ya )?llego\b(?! (a|al|en)\b)|(tu|el) (compra|paquete|pedido|envio) (ya )?(fue|ha sido|se ha|esta|quedo) entregad[oa]|(fue|ha sido|ya fue) entregad[oa]|se entrego|ya llego tu|llego tu (compra|paquete|pedido)|lo recibio|recibido por|(was|has been|got) delivered|your (package|order|item)s? (was|were|has been|have been) (delivered|left))\b|^entregad[oa]\b|^delivered\b/;
const DELAYED = /\b(retras|demora|demorad|llegara (mas tarde|despues)|cambio (en )?la fecha de entrega|nueva fecha de entrega|reprogramad|delay|running late|arriving late|late delivery|new delivery date|now arriving)/;
const PICKUP = /\b(list[oa] para (retirar|recoger|recolectar)|ya (puedes|podes) (retirarlo|recogerlo|retirar|recoger|pasar por)|disponible para (retiro|recoger|recoleccion)|esta en (el|un) (punto|locker|casillero)|en el punto de (entrega|retiro)|ready for pickup|available for pickup)\b/;
const NEAR = /\b(?:esta a|faltan|quedan|a) (\d{1,2}) (?:paradas?|entregas? antes)\b|\b(\d{1,2}) (?:paradas?|stops?) (?:away|de distancia|antes)\b/;
const OUT = /\b(llega hoy|llegara hoy|lo recibes hoy|recibes hoy|hoy llega|hoy recibes|hoy (te |le )?entregamos|(sera|va a ser) entregad[oa] hoy|te lo (entregamos|llevamos) hoy|entregaremos hoy|(compra|paquete|pedido|envio|entrega) (ya )?esta por llegar|(compra|paquete|pedido|envio) ya (casi )?llega|ya (casi )?llega tu (compra|paquete|pedido|envio)|(compra|paquete|pedido|envio) (ya )?esta (muy )?cerca|(el )?repartidor (esta|va|ya)|sale (hoy )?(a|para) (reparto|entrega)|salio (a|para) (reparto|entrega)|en reparto|en ruta (de entrega|a tu domicilio)|repartidor (va|esta) en camino|out for delivery|arriving today|arrives today|will arrive today|delivery today)\b/;
const SHIPPED = /\b(en camino|enviad[oa]|enviamos tu|despachamos|despachad[oa]|ya (salio|sale) (tu|el)|fue enviad|ha sido enviad|se envio|en transito|esta viajando|(llego|esta) (a|en) tu ciudad|(manana|pasado manana) (te |le )?entregamos|entregaremos|shipped|on (its|the) way|in transit|dispatched)\b/;
const ORDERED = /\b(compraste|gracias por tu (compra|pedido)|confirmamos tu (compra|pedido)|(pedido|compra|orden) (confirmad[oa]|realizad[oa]|recibid[oa]|aprobad[oa])|recibimos tu (pedido|compra|pago)|tu pedido de amazon|estamos preparando|preparando tu (pedido|paquete|envio|compra)|en preparacion|order (confirmed|placed|received)|thanks for your order|thank you for your order)\b|^(pedido|ordered)\b/;

// Lo que se dice en los chats (en un correo de compra, «llega mañana» también sale en la confirmación)
const CHAT_OUT = /\b((tu|la|su) entrega (es|sera|esta programada para) hoy|hoy es (el dia de )?(tu|la|su) entrega|(va|vamos|voy) (en camino )?(a|hacia) tu domicilio|estamos (muy )?cerca|(el|tu|su) (mensajero|conductor|chofer) (esta|va|ya|llega)|(comenzamos|empezamos|iniciamos) (el |tu |nuestro )?(recorrido|reparto|ruta)|salimos a (entregar|repartir))\b/;
const CHAT_SHIPPED = /\b(llega|llegara|llegaran|llegan|lo recibes|la recibes|los recibes|recibiras) (manana|pasado manana|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|entre el)\b/;
// Ya está cerca, aunque no diga cuántas paradas faltan
const NEAR_WORDS = /\b((compra|paquete|pedido|envio|repartidor|mensajero|conductor) (ya )?(esta|va) (muy )?cerca|estamos (muy )?cerca|(compra|paquete|pedido|envio|repartidor) ya (casi )?llega|ya (casi )?llega tu|a punto de llegar|esta llegando|(siguiente|proxima) (parada|entrega)|next stop|nearby|almost there)\b/;
const NEXT_STOP = /\b(eres|es|seras) (la )?(siguiente|proxima) (parada|entrega)\b|\byou('| a)re (the )?next\b/;
// Ya está en tu puerta: el repartidor habla en primera persona («¡Hola, llegué! Estamos en la puerta»)
const DOOR = /\b((ya )?(estamos|estoy) (afuera|en (la|tu) (puerta|entrada|porton|caseta|recepcion))|(ya )?llegue|ya llegamos)\b(?! (a|al|en|tarde)\b)/;

function statusOf(all: string, chat = false): { status: PackageStatus; problem: PackageProblem | null } | null {
    if (CANCELED.test(all)) return { status: "canceled", problem: null };
    if (RETURNED.test(all)) return { status: "problem", problem: "returned" };
    if (FAILED.test(all)) return { status: "problem", problem: "failed" };
    if (ISSUE.test(all)) return { status: "problem", problem: "issue" };
    if (HANDED.test(all)) return { status: "shipped", problem: null };
    if (DELIVERED.test(all)) return { status: "delivered", problem: null };
    if (DELAYED.test(all)) return { status: "problem", problem: "delayed" };
    if (PICKUP.test(all) || NEAR.test(all) || OUT.test(all) || (chat && (CHAT_OUT.test(all) || NEXT_STOP.test(all) || DOOR.test(all)))) return { status: "out", problem: null };
    if (SHIPPED.test(all) || (chat && CHAT_SHIPPED.test(all))) return { status: "shipped", problem: null };
    if (ORDERED.test(all)) return { status: "ordered", problem: null };
    return null;
}

// --- Cuándo llega ----------------------------------------------------------------------------------

const WEEKDAYS: Record<string, number> = {
    domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
    sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};
const WEEKDAY = Object.keys(WEEKDAYS).join("|");

/** El primer día desde `from` (incluido) con ese número; mejor si también cae en ese día de la semana */
function dayOfMonth(from: string, day: number, weekday: number | null): string | null {
    let first: string | null = null;
    for (let i = 0; i <= 45; i++) {
        const iso = addDays(from, i);
        const d = parseDate(iso);
        if (d.getDate() !== day) continue;
        if (weekday === null || d.getDay() === weekday) return iso;
        first ??= iso;
    }
    return first;
}

/** El próximo jueves después de `from` («llega el jueves», dicho un jueves, es el de la semana que viene) */
function nextWeekday(from: string, weekday: number): string {
    const d = parseDate(from).getDay();
    return addDays(from, ((weekday - d + 7) % 7) || 7);
}

/** Los días que nombra el texto: «24 de diciembre», «jueves 24», «el jueves», «hoy», «mañana» */
function dayMentions(text: string, receivedOn: string): Found<string>[] {
    const out = dates(text, receivedOn);
    // «jueves 24» sin mes (con mes ya lo encontró dates)
    for (const m of text.matchAll(new RegExp(`\\b(${WEEKDAY}),? (\\d{1,2})\\b(?!(?: de|,)? (?:${MONTH})\\b)`, "g"))) {
        const iso = dayOfMonth(receivedOn, Number(m[2]), WEEKDAYS[m[1]]);
        if (iso) out.push({ value: iso, index: m.index });
    }
    // «el jueves», «Thursday» solos
    for (const m of text.matchAll(new RegExp(`\\b(${WEEKDAY})\\b(?!,? (?:\\d|(?:${MONTH})\\b))`, "g"))) {
        out.push({ value: nextWeekday(receivedOn, WEEKDAYS[m[1]]), index: m.index });
    }
    // «hoy», «mañana», «pasado mañana» (no «por la mañana»)
    for (const m of text.matchAll(/\b(pasado manana|(?<!\b(?:la|esta|en la|por la) )manana|hoy|today|tomorrow)\b/g)) {
        const add = m[1] === "pasado manana" ? 2 : m[1] === "manana" || m[1] === "tomorrow" ? 1 : 0;
        out.push({ value: addDays(receivedOn, add), index: m.index });
    }
    return out.sort((a, b) => a.index - b.index);
}

// Después de estas palabras va el día de la entrega
const ARRIVAL = /\b(llega|llegan|llegara|llegaran|llegaria|lo recibes|recibes|recibiras|recibira|entrega (estimada|prevista|programada)|fecha (estimada |prevista )?de (entrega|llegada)|nueva fecha|ahora llega|entregaremos|arriv\w*|deliver(y|ed)? (date|estimate|by|on)|expected|estimated|guaranteed)\b/g;
// … y después de estas, el del nuevo intento
const RETRY = /\b(nuevo intento|lo intentaremos|intentaremos (de nuevo|entregar)|volveremos a (intentar|visitar)|reprogramad\w*|nueva fecha|ahora llega|llegara|we'll try again|next attempt|try again)\b/g;
const RANGE_GLUE = /^[^.·|]{0,22}?(\by\b|\bo\b|\bal\b|\ba\b|\band\b|\bor\b|\bto\b|\bhasta\b|[-–])/;
const DAY_RANGE = new RegExp(`\\b(?:del|entre el|between) (\\d{1,2}) (?:al|y el|y|and|-) (\\d{1,2})(?: de)? (${MONTH})\\b|\\b(${MONTH})\\.? (\\d{1,2}) ?[-–] ?(\\d{1,2})\\b`);

/** Cuándo llega: el día (o el rango) que va después de «llega», «entrega estimada», «nuevo intento»… */
function arrival(text: string, receivedOn: string, words: RegExp): { eta: string; etaFrom: string | null } | null {
    // «del 22 al 24 de diciembre», «Dec 22-24»
    const range = text.match(DAY_RANGE);
    const days = dayMentions(text, receivedOn);
    for (const w of text.matchAll(new RegExp(words.source, "g"))) {
        const end = w.index + w[0].length;
        if (range && range.index! >= end && range.index! - end <= 30) {
            const month = MONTHS[range[3] ?? range[4]];
            const [a, b] = range[3] ? [Number(range[1]), Number(range[2])] : [Number(range[5]), Number(range[6])];
            const from = dayOfMonth(receivedOn, a, null), to = dayOfMonth(receivedOn, b, null);
            if (from && to && parseDate(to).getMonth() + 1 === month) return { eta: to, etaFrom: from < to ? from : null };
        }
        const i = days.findIndex((d) => d.index >= end && d.index - end <= 40);
        if (i < 0) continue;
        const first = days[i], second = days[i + 1];
        // «entre el lunes 22 y el miércoles 24»
        if (second && second.index - first.index <= 40 && second.value > first.value && RANGE_GLUE.test(text.slice(first.index + 1, second.index))) {
            return { eta: second.value, etaFrom: first.value };
        }
        return { eta: first.value, etaFrom: null };
    }
    return null;
}

// --- A qué hora -----------------------------------------------------------------------------------

const TIME = String.raw`(\d{1,2})(?::(\d{2}))? ?(a\.? ?m\.?|p\.? ?m\.?|hrs?\.?|hs\.?|h\b)?`;
const WINDOW = new RegExp(`(entre (?:las )?|de (?:las )?|between )?${TIME} ?(?:-|–|a|y|to|and|hasta) ?(?:las )?${TIME}`, "g");
const BEFORE = new RegExp(`\\b(?:antes de las|a mas tardar a las|hasta las|before|by) ${TIME}`);

type Clock = { h: number; m: number; meridiem: "a" | "p" | "24" | null };

const clock = (h: string, m: string | undefined, mer: string | undefined): Clock => ({
    h: Number(h),
    m: Number(m ?? 0),
    meridiem: !mer ? null : mer.startsWith("a") ? "a" : mer.startsWith("p") ? "p" : "24",
});
const explicit = (c: Clock, minutes: string | undefined) => c.meridiem !== null || minutes !== undefined;

function to24(c: Clock, meridiem = c.meridiem): string | null {
    let h = c.h;
    if (meridiem === "p" && h < 12) h += 12;
    if (meridiem === "a" && h === 12) h = 0;
    if (h > 23 || c.m > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(c.m).padStart(2, "0")}`;
}

/** «Entre las 2:00 p. m. y las 6:00 p. m.», «de 14:00 a 18:00», «2:00 – 6:00 p. m.», «antes de las 9 p. m.» */
function windowOf(text: string): DeliveryWindow | null {
    for (const m of text.matchAll(WINDOW)) {
        const a = clock(m[2], m[3], m[4]), b = clock(m[5], m[6], m[7]);
        // Con minutos o a. m./p. m. en las dos (o «entre las…»): «del 22 al 24» no es un horario
        if (!m[1] && !(explicit(a, m[3]) && explicit(b, m[6]))) continue;
        let ma = a.meridiem, mb = b.meridiem;
        if (ma === null && mb === null) {
            if (a.h >= 1 && a.h <= 7) ma = mb = "p"; // «de 2 a 6»: por la tarde
            else if (b.h < a.h) [ma, mb] = ["a", "p"]; // «de 10 a 2»
        } else if (ma === null) {
            // «2:00 – 6:00 p. m.» es por la tarde; «11:00 – 3:00 p. m.» empieza por la mañana
            const asB = to24(a, mb), end = to24(b, mb);
            ma = mb === "p" && asB && end && asB >= end ? "a" : mb;
        } else if (mb === null) {
            const asA = to24(b, ma), start = to24(a, ma);
            mb = ma === "a" && asA && start && asA <= start ? "p" : ma;
        }
        const from = to24(a, ma), to = to24(b, mb);
        if (from && to && from < to && from >= "06:00") return { from, to };
    }
    const before = text.match(BEFORE);
    if (before) {
        const c = clock(before[1], before[2], before[3]);
        const to = to24(c, c.meridiem ?? (c.h <= 9 ? "p" : "24"));
        if (to && to >= "08:00") return { from: null, to };
    }
    return null;
}

// --- Paquetería, guía, quién lo recibió --------------------------------------------------------------

const CARRIERS: [RegExp, string][] = [
    [/\bmercado envios\b/, "Mercado Envíos"],
    [/\bamazon (logistics|shipping|transportation)\b|\brepartidor de amazon\b|\b(enviado|entregado|transportado) por amazon\b|\bamzl\b/, "Amazon"],
    [/\bestafeta\b/, "Estafeta"],
    [/\bdhl\b/, "DHL"],
    [/\bfedex\b/, "FedEx"],
    [/\b(por|con|via|transportista:?|carrier:?) ups\b|\bups (ground|express|standard)\b/, "UPS"],
    [/\bredpack\b/, "Redpack"],
    [/\bpaquetexpress\b/, "Paquetexpress"],
    [/\b99 ?minutos\b/, "99 Minutos"],
    [/\bj ?& ?t( express)?\b|\bj&t\b/, "J&T Express"],
    [/\bimile\b/, "iMile"],
    [/\bivoy\b/, "iVoy"],
    [/\bsendex\b/, "Sendex"],
    [/\bcorreos de mexico\b|\bmexpost\b/, "Correos de México"],
    [/\bcastores\b/, "Castores"],
    [/\btres ?guerras\b/, "Tresguerras"],
];

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const tidy = (text: string) => text.replace(/\s+/g, " ").replace(/^[\s:•·\-–]+|[\s:•·\-–.,;]+$/g, "").trim();

function carrierOf(all: string, original: string): string | null {
    for (const [re, name] of CARRIERS) if (re.test(all)) return name;
    const m = original.match(/(?:transportista|paqueter[ií]a|empresa de env[ií]os|carrier)\s*:\s*([^·\n,;.|]{2,30})/i);
    return m ? capitalize(tidy(m[1])) : null;
}

const TRACKING = /\b(?:numero de |no\. de )?(?:guia|rastreo|seguimiento|tracking(?: id| number)?)(?: (?:no\.?|n°|#|numero))?:? ?[#•]? ?(?=[a-z0-9-]*\d{3})([a-z0-9][a-z0-9-]{3,})/;

function trackingOf(all: string): string | null {
    const m = all.match(TRACKING);
    if (!m) return null;
    const code = m[1].replace(/-/g, "");
    return code.length >= 4 ? code.slice(-4).toUpperCase() : null;
}

/** En inglés, en español (Amazon en inglés) */
const RECEIVED_EN: [RegExp, string][] = [
    [/front (door|porch)|porch/i, "Puerta principal"],
    [/mail ?room|front desk|reception|concierge|leasing office/i, "Recepción"],
    [/mailbox/i, "Buzón"],
    [/resident|handed directly|in person/i, "En persona"],
    [/neighbou?r/i, "Con un vecino"],
    [/garage/i, "Cochera"],
    [/back door/i, "Puerta trasera"],
    [/parcel room|package room/i, "Cuarto de paquetes"],
    [/locker/i, "Locker"],
    [/safe place/i, "Lugar seguro"],
];

function receivedByOf(original: string): string | null {
    const m = original.match(/(?:lo recibi[oó]|recibido por|recibi[oó]|entregado a|se entreg[oó] a|se entreg[oó] en|entregado en|lo dejamos en|lo dejaron en|dejado en|delivered to|left (?:at|in|on|with)|handed (?:directly )?to)\s*:?\s*([^·.,;|\n]{2,48})/i);
    if (!m) return null;
    const value = tidy(m[1].split(/\s+(?:el|a las|at|on|el día)\s+/i)[0]);
    if (value.length < 2) return null;
    for (const [re, name] of RECEIVED_EN) if (re.test(value) && /^[\x20-\x7e]+$/.test(value)) return name;
    return capitalize(value.slice(0, 32));
}

const REASONS: [RegExp, string][] = [
    [/domicilio cerrado|negocio cerrado|business (was )?closed/, "Domicilio cerrado"],
    [/no habia nadie|nadie (en casa|para recibir|recibio|atendio)|destinatario ausente|ausente|no one (was )?(available|home|there)|nobody (was )?(home|available|there)/, "No había nadie para recibirlo"],
    [/direccion (incorrecta|incompleta|erronea|no encontrada)|no (encontramos|ubicamos|localizamos) (tu|el) domicilio|domicilio (incorrecto|incompleto|no localizado)|address (issue|problem|not found|incorrect)/, "Problema con la dirección"],
    [/acceso (restringido|denegado)|no (pudimos|se pudo) (acceder|entrar)|access (problem|issue|denied)|unable to access/, "No pudieron entrar"],
    [/mal clima|mal tiempo|condiciones climaticas|weather/, "Mal clima"],
    [/zona de riesgo|zona restringida/, "Zona de riesgo"],
    [/(paquete|pedido) (extraviado|perdido)|(package|shipment) (was )?lost/, "El paquete se perdió"],
    [/(paquete|pedido) danado|(package|shipment) (was )?damaged/, "El paquete llegó dañado"],
    [/(se requiere|requiere|faltaba|falto) (la )?firma|signature (was )?required/, "Hacía falta una firma"],
    [/codigo de (entrega|seguridad)|(delivery|security) code/, "Faltó el código de entrega"],
];

function reasonOf(all: string, original: string): string | null {
    const m = original.match(/\bmotivo\s*:\s*([^·\n.;|]{3,44})/i);
    if (m) return capitalize(tidy(m[1]));
    for (const [re, text] of REASONS) if (re.test(all)) return text;
    return null;
}

const ATTENDED = /\b(alguien (tiene que|debe|necesita) (estar|recibir)|se requiere (la )?(firma|identificacion)|requiere firma|firma (requerida|del destinatario)|ten a la mano|codigo de entrega|pin de entrega|palabra clave|clave (para recibir|de entrega)|signature required|someone (must|needs to|will need to) be (home|present|available)|delivery code)\b/;

// «Clave para recibir: PERA», «darle la palabra clave LIMA a tu transportista», «Tu código de entrega es 4821»
const DELIVERY_KEY = /\b(?:clave para recibir(?:lo|la)?|palabra clave|clave de entrega|c[oó]digo de entrega|c[oó]digo para recibir(?:lo|la)?|pin de entrega)\s*(?:es|ser[aá])?\s*:?\s*["“«]?([\p{L}\d][\p{L}\d-]{2,11})(?![\p{L}\d])/iu;

/** La clave va en mayúsculas o en números («la palabra clave que te mandamos» no es una) */
function deliveryKeyOf(original: string): string | null {
    const key = original.match(DELIVERY_KEY)?.[1];
    return key && key === key.toLocaleUpperCase("es") && /[\p{Lu}\d]/u.test(key) ? key : null;
}

// --- El producto ----------------------------------------------------------------------------------------

const NOT_A_PRODUCT = /^(tus?|your|el|la|los|las|hola|hi|gracias|thanks|pedido|compra|order|env[ií]o|entrega|total|subtotal|precio|cantidad|llega|mercado ?libre|amazon)\b/i;

/** El nombre de un producto, sin «y 2 productos más», el precio ni la cantidad. null si no parece un producto */
export function cleanProduct(raw: string): string | null {
    const name = tidy(
        raw
            .replace(/["“”«»]/g, "")
            .replace(/\s+(y|and) \d{1,2} (art[ií]culos?|productos?|items?|more items?)( m[aá]s)?.*$/i, "")
            .replace(/\s*(\.\.\.|…)\s*$/, "")
            .replace(/^\s*(\d{1,3}\s*[x×]|[x×]\s*\d{1,3})\s+/i, "")
            .replace(/\s+(cantidad|cant\.|qty|quantity)\s*:?\s*\d+.*$/i, "")
            .replace(/\s+(\$|mx\$|us\$)\s?[\d,.]+.*$/i, ""),
    );
    if (name.length < 3 || !/\p{L}{2}/u.test(name) || NOT_A_PRODUCT.test(name)) return null;
    return name.slice(0, 90);
}

const QUANTITY_LINE = /^((cantidad|cant\.?|unidades?|qty|quantity)\s*:?\s*\d+|\d+\s*(unidad(es)?|u\.|pzas?\.?|piezas?)\b|(\$|mx\$|us\$)\s?\d)/i;

/** Un correo pegado tal cual: la línea de antes de la cantidad o el precio */
function productFromLines(text: string): string | null {
    const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 1; i < lines.length; i++) {
        if (!QUANTITY_LINE.test(lines[i])) continue;
        const prev = lines[i - 1];
        if (prev.length > 100 || /[:?]$/.test(prev) || /\b(llega|entreg|envi|paquete|pedido|compra|total)/i.test(prev)) continue;
        const name = cleanProduct(prev);
        if (name) return name;
    }
    return null;
}

function productOf(subject: string, text: string): string | null {
    // Lo pone el script
    let m = text.match(/(?:^|·)\s*Producto:\s*([^·]{2,100})/i);
    if (m) return cleanProduct(m[1]);
    // Amazon: Enviado: "Audífonos inalámbricos…" (o sin comillas)
    m = subject.match(/["“«]([^"”»]{2,140})["”»]/)
        ?? subject.match(/^(?:enviado|entregado|pedido|en reparto|llega hoy|ordered|shipped|delivered|out for delivery|arriving(?: today)?)\s*:\s*(.{3,140})$/i);
    if (m) return cleanProduct(m[1]);
    // Mercado Libre: «Compraste Audífonos…», «Tu compra de Audífonos… está en camino» (en el asunto o el texto)
    for (const where of [subject, text]) {
        m = where.match(/(?:compraste|tu compra de|pediste|tu pedido de)\s+(.{3,100}?)(?:\s+(?:est[aá]|ya|fue|ha|se|llega|lleg[oó]|va|y)\b|[!¡.?·]|$)/i);
        const name = m ? cleanProduct(m[1]) : null;
        if (name) return name;
    }
    m = text.match(/\b(?:art[ií]culo|item|product)s?\s*:\s*([^·\n]{3,100})/i);
    if (m) {
        const name = cleanProduct(m[1]);
        if (name) return name;
    }
    return productFromLines(text);
}

function itemsOf(all: string): number | null {
    const more = all.match(/\b(?:y|and) (\d{1,2}) (?:articulos?|productos?|items?|more items?)(?: mas)?\b/);
    if (more) return Number(more[1]) + 1;
    const count = all.match(/\b(\d{1,2}) (?:productos|articulos|items|paquetes)\b/);
    return count && Number(count[1]) >= 2 ? Number(count[1]) : null;
}

// --- El correo -------------------------------------------------------------------------------------------

const PREFIXES = /^\s*((rv|fw|fwd|re)\s*:\s*)+/i;

/** Lo que dice un aviso de un envío, sin la tienda (un correo la saca del remitente; un WhatsApp, del chat) */
export type ShippingUpdate = Omit<PackageEvent, "store" | "storeName" | "domain">;

/** Qué dice un correo de una compra. null si no es de Mercado Libre o Amazon, o no se entiende */
export function parsePackageEmail(input: { subject: string; text: string; domain: string; at: number; key?: string | null; order?: string | null }): PackageEvent | null {
    const store = storeOf(input.domain);
    if (!store) return null;
    const update = parseShipping(input);
    // Los últimos 4 de la compra solo sirven para tu lista de Mercado Libre
    return update && { store: store.store, storeName: store.name, domain: store.domain, ...update, order: store.store === "mercadolibre" && /^\d{4}$/.test(input.order ?? "") ? input.order! : null };
}

/**
 * Qué dice el texto de un aviso de un envío (un correo o un mensaje): el estado, cuándo llega, la
 * paquetería… null si no es de una compra tuya o no se entiende. `chat`: un mensaje de WhatsApp de
 * la tienda o de la paquetería (src/lib/package-chat.ts), que entiende también cómo se dice ahí.
 */
export function parseShipping(input: { subject: string; text: string; at: number; key?: string | null; chat?: boolean }): ShippingUpdate | null {
    const subject = input.subject.replace(PREFIXES, "").trim();
    const s = plain(subject);
    const body = plain(input.text).replace(/\bsin (retrasos?|demoras?)\b/g, " ");
    const all = `${s} · ${body}`;
    const chat = input.chat === true;

    if (SELLER.test(all) || REVIEW.test(s) || RETURN.test(s)) return null;
    // Sin lo que todavía no pasa («te avisaremos cuando esté cerca»)
    const signal = `${s} · ${body.replace(NOISE, " ")}`;
    // Que sea de una compra tuya: lo dice el texto, o el script encontró el pedido, el producto o la guía
    if (!MINE.test(all) && !(chat && (CHAT_MINE.test(all) || NEXT_STOP.test(signal) || DOOR.test(signal))) && !input.key && !/(?:^|·)\s*producto:/i.test(input.text) && !TRACKING.test(all)) return null;
    const found = statusOf(signal, chat);
    if (!found) return null;

    const receivedOn = isoDate(new Date(input.at));
    let { status } = found;
    const { problem } = found;
    const original = `${subject} · ${input.text}`;

    let eta: string | null = null;
    let etaFrom: string | null = null;
    if (status === "problem" && (problem === "failed" || problem === "delayed")) {
        ({ eta, etaFrom } = arrival(all, receivedOn, RETRY) ?? arrival(all, receivedOn, ARRIVAL) ?? { eta: null, etaFrom: null });
    } else if (status !== "delivered" && status !== "canceled") {
        ({ eta, etaFrom } = arrival(all, receivedOn, ARRIVAL) ?? { eta: null, etaFrom: null });
        // Sin «llega…»: la primera fecha con mes que no pasó
        if (!eta && status !== "out") eta = dates(all, receivedOn).find((d) => d.value >= receivedOn)?.value ?? null;
    }
    // «Sale a reparto mañana» todavía es un envío; «va en camino, llega hoy» ya es hoy
    if (status === "out" && eta && eta > receivedOn) status = "shipped";
    else if (status === "shipped" && eta === receivedOn && !etaFrom) status = "out";
    if (status === "out") {
        eta = receivedOn;
        etaFrom = null;
    }
    if (status === "delivered") eta = receivedOn;

    const stopsFound = status === "out" ? all.match(NEAR) : null;
    const stops = stopsFound ? Number(stopsFound[1] ?? stopsFound[2]) : status === "out" && NEXT_STOP.test(signal) ? 0 : null;
    const minutes = status === "out" ? all.match(/\b(?:unos|aprox\.?|aproximadamente|en|a|about|in) (\d{1,3}) ?(?:min|mins|minutos|minutes)\b/) : null;
    const door = status === "out" && chat && DOOR.test(signal);
    const deliveryKey = status === "delivered" || status === "canceled" ? null : deliveryKeyOf(original);
    const pickup = status === "out" && PICKUP.test(all)
        ? capitalize(tidy((original.match(/(?:recogerlo|retirarlo|recoger|retirar|recolectar|pick (?:it )?up)\s+(?:en|at)\s+([^·.,;|\n]{3,60})/i)?.[1] ?? "").replace(/\s+(?:hasta|antes de|a partir de|desde el|before|until|by)\b.*$/i, ""))) || "El punto de entrega"
        : null;

    return {
        key: input.key ?? null,
        order: null,
        product: productOf(subject, input.text),
        items: itemsOf(all),
        status,
        problem: status === "problem" ? problem : null,
        reason: status === "problem" || status === "canceled" ? reasonOf(all, original) : null,
        eta,
        etaFrom,
        window: status === "out" || status === "shipped" ? windowOf(all) : null,
        carrier: carrierOf(all, original),
        tracking: trackingOf(all),
        receivedBy: status === "delivered" ? receivedByOf(original) : null,
        stops,
        minutes: minutes ? Number(minutes[1]) : null,
        near: status === "out" && !pickup && (door || stops !== null || minutes !== null || NEAR_WORDS.test(signal)),
        door: door && !pickup,
        deliveryKey,
        attended: ATTENDED.test(all) || deliveryKey !== null,
        pickup,
        at: input.at,
        receivedOn,
    };
}

// --- Textos ------------------------------------------------------------------------------------------------

export const STATUS_LABEL: Record<PackageStatus, string> = {
    ordered: "Compra confirmada",
    shipped: "En camino",
    out: "Llega hoy",
    delivered: "Entregado",
    problem: "Problema con el envío",
    canceled: "Cancelado",
};

export const PROBLEM_LABEL: Record<PackageProblem, string> = {
    failed: "No se pudo entregar",
    delayed: "Retrasado",
    returned: "Regresa a la tienda",
    issue: "Problema con el envío",
};

/** «Jueves 24» → «el jueves 24»; hoy y mañana, por su nombre */
export function dayText(iso: string, today: string): string {
    if (iso === today) return "hoy";
    if (iso === addDays(today, 1)) return "mañana";
    return `el ${shortDate(iso).toLowerCase()}`;
}

/** «llega el jueves 24», «llega entre el lunes 22 y el miércoles 24» */
export function arrivalText(eta: string | null, etaFrom: string | null, today: string): string | null {
    if (!eta) return null;
    if (etaFrom && etaFrom < eta) return `llega entre ${dayText(etaFrom, today)} y ${dayText(eta, today)}`;
    return `llega ${dayText(eta, today)}`;
}

/** «2:00 – 6:00 p. m.», «antes de las 9:00 p. m.» */
export function windowText(window: DeliveryWindow): string {
    return window.from ? `${formatTime(window.from)} – ${formatTime(window.to)}` : `antes de las ${formatTime(window.to)}`;
}

/** Para el historial y la prueba de Configuración: «Amazon · Audífonos · En camino · llega el jueves 24 · Estafeta •7731» */
export function describePackageEvent(event: PackageEvent, today = isoDate(new Date())): string {
    const what = event.status === "problem" && event.problem
        ? PROBLEM_LABEL[event.problem]
        : event.status !== "out" ? STATUS_LABEL[event.status]
        : event.pickup ? "Listo para recoger"
        : event.door ? "En tu puerta"
        : event.stops !== null ? (event.stops === 0 ? "Eres la siguiente parada" : `A ${event.stops} ${event.stops === 1 ? "parada" : "paradas"}`)
        : event.minutes !== null ? `A unos ${event.minutes} min`
        : event.near ? "Ya está cerca" : STATUS_LABEL.out;
    return [
        event.storeName,
        event.product ?? "(sin nombre del producto)",
        what,
        event.status !== "out" && event.status !== "delivered" ? arrivalText(event.eta, event.etaFrom, today) : null,
        event.window ? windowText(event.window) : null,
        event.pickup ? `en ${event.pickup}` : null,
        event.receivedBy ? `lo recibió: ${event.receivedBy.toLowerCase()}` : null,
        event.reason,
        event.carrier && event.tracking ? `${event.carrier} •${event.tracking}` : event.carrier ?? (event.tracking ? `guía •${event.tracking}` : null),
        event.deliveryKey ? `clave para recibirlo: ${event.deliveryKey}` : event.attended ? "alguien tiene que recibirlo" : null,
    ].filter(Boolean).join(" · ");
}
