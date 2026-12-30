import { plain } from "@/lib/email-text";
import { PROMO, type ChatEvent } from "@/lib/package-chat";
import { cleanProduct, parseShipping } from "@/lib/package-email";
import type { DockNotification } from "@/types/notification";

// Los avisos de la app de Mercado Libre en el teléfono (los push): «¡En camino!» con «Llega mañana.
// Lámpara De Escrit... y 1 más.», «¡Llega hoy!», «Entregamos tu paquete»… Llegan como cualquier
// notificación (la app del teléfono los reenvía con el nombre de la app) y se leen como un mensaje
// del chat de la tienda (src/lib/package-chat.ts): con el mismo lector que los correos
// (parseShipping), y applyChatEvent (src/lib/packages.ts) decide de qué paquete son. El producto
// viene cortado a unas 20 letras: se junta con el del correo o el del WhatsApp por el principio del
// nombre y, si no es de ninguno de tus paquetes, no cambia nada (los paquetes salen de los correos).

const APP = "Mercado Libre";

/** De la app de Mercado Libre (la de Mercado Pago no: es de pagos) */
export const isMercadoLibreApp = (n: Pick<DockNotification, "source">) => /^mercado ?libre$/.test(plain(n.source ?? "").replace(/[^a-z]+/g, " ").trim());

// La publicidad de la app sobre lo que viste o dejaste en el carrito («Llega mañana si lo compras hoy»)
const APP_PROMO = /\b(si (lo |la |los |las )?compras|compral[oa]s?|comprarl[oa]s?|compra (ahora|ya|hoy|antes)|tu carrito|tus favoritos|que viste|te (puede|podria) (interesar|gustar)|te recomendamos|recomendados para ti|(lo|la) sigues queriendo|todavia (lo|la) quieres|sigue disponible|ultimas (piezas|unidades)|bajo de precio|nuevo precio|precio especial)\b/;

// El nombre cortado: «Lámpara De Escrit...», «Mochila Urbana ...» (lo de después: «y 1 más»)
const CUT = /^(.*?)\s*(?:\.{2,}|…)\s*(.*)$/u;
const ELLIPSIS = /\.{2,}|…/u;
// Los otros productos del mismo envío
const MORE = /^y (\d{1,2}) m[aá]s\b[.!]?\s*/iu;
const MORE_END = /\s+y (\d{1,2}) m[aá]s[.!]?$/iu;
// Lo que va antes del nombre en la misma frase: «Tu compra Lámpara…», «Compraste Lámpara…»
const LEAD_IN = /^((?:tus? (?:compras?|paquetes?|pedidos?|env[ií]os?)(?: de)?|compraste|pediste)\s+)/iu;

/** «Funda Para Celular»: un nombre corto no sale cortado, pero va con mayúsculas como los de la tienda */
function titleLike(s: string) {
    const words = s.split(" ").filter((w) => /\p{L}{3}/u.test(w));
    return s.length <= 30 && words.length >= 2 && words.every((w) => /^[\p{Lu}\d]/u.test(w));
}

/** El producto del aviso y lo demás que dice: «Llega mañana. Lámpara De Escrit... y 1 más.» */
export function splitPushText(text: string): { lead: string[]; product: string | null; more: number } {
    const sentences = text
        .replace(/\s+/g, " ")
        .trim()
        .split(/(?<=[.!?…])\s+(?=[\p{Lu}\d¡¿"“«])/u)
        // Las preguntas no cuentan («¿Qué te pareció Lámpara De Escrit...?»)
        .filter((s) => s && !s.startsWith("¿") && !s.endsWith("?"));

    // El que viene cortado
    const at = sentences.findIndex((s) => ELLIPSIS.test(s));
    if (at >= 0) {
        const [, cut, after] = sentences[at].match(CUT) ?? ["", "", ""];
        let name = cut.replace(/^(?:producto|art[ií]culo)s?:\s*/iu, "");
        let rest = after;
        const more = rest.match(MORE);
        if (more) rest = rest.slice(more[0].length);
        const lead = sentences.slice(0, at);
        const intro = name.match(LEAD_IN);
        if (intro) {
            lead.push(intro[1].trim());
            name = name.slice(intro[0].length);
        }
        if (rest.trim()) lead.push(rest.trim());
        lead.push(...sentences.slice(at + 1));
        return { lead, product: name.trim() || null, more: more ? Number(more[1]) : 0 };
    }

    // Uno corto, entero: la última frase si tiene «y 1 más» o parece un nombre
    const last = sentences.at(-1) ?? "";
    const more = last.match(MORE_END);
    const name = (more ? last.slice(0, more.index) : last).replace(/[.!]+$/u, "").trim();
    if (name && (more || titleLike(name))) return { lead: sentences.slice(0, -1), product: name, more: more ? Number(more[1]) : 0 };
    return { lead: sentences, product: null, more: 0 };
}

/** Qué dice un aviso de la app de Mercado Libre. null si no habla de un envío tuyo (la publicidad, las preguntas…) */
export function parsePushMessage(input: { title: string; text: string; at: number }): ChatEvent | null {
    const title = input.title.replace(/\s+/g, " ").trim();
    const all = plain(`${title} · ${input.text}`);
    if (PROMO.test(all) || APP_PROMO.test(all)) return null;
    const { lead, product, more } = splitPushText(input.text);
    const name = product ? cleanProduct(product) : null;
    // Como lo manda el script de los correos: «Producto: …» (y cuántos más van en el envío)
    const items = more > 0 ? ` y ${more} ${more === 1 ? "producto" : "productos"} más` : "";
    const text = [...lead, name ? `Producto: ${name}${items}` : null].filter(Boolean).join(" · ");
    const update = parseShipping({ subject: title.slice(0, 120), text, at: input.at, chat: true });
    if (!update) return null;
    return { ...update, store: "mercadolibre", chat: APP, chatCarrier: null, codes: [] };
}

/**
 * Una notificación de la app de Mercado Libre: lo que dice del envío. null si es de otra app o no
 * habla de un envío.
 */
export function parsePackagePush(n: DockNotification): ChatEvent | null {
    if (!isMercadoLibreApp(n)) return null;
    // De la nube llega cuando el dock se conecta: cuenta la hora en que se mandó
    const at = n.sentAt !== undefined && n.sentAt <= n.receivedAt ? n.sentAt : n.receivedAt;
    return parsePushMessage({ title: n.title, text: n.message, at });
}
