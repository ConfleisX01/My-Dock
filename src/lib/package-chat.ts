import { plain } from "@/lib/email-text";
import { parseShipping, type PackageStore, type ShippingUpdate } from "@/lib/package-email";
import type { DockNotification } from "@/types/notification";

// Los WhatsApp de tus compras: Mercado Libre (y Mercado Envíos), Amazon y las paqueterías mandan
// «¡Hoy llega tu compra!», «El repartidor está cerca», «Entregamos tu paquete»… Llegan como cualquier
// notificación (la app del teléfono reenvía las de WhatsApp; WhatsApp para Windows, por el centro de
// notificaciones) y se entienden con el mismo lector que los correos (parseShipping). Solo se leen
// los chats de esas empresas, por su nombre: los demás no se tocan. A qué paquete le toca lo decide
// applyChatEvent (src/lib/packages.ts).

export interface ChatEvent extends ShippingUpdate {
    /** La tienda del chat; null si es una paquetería (entregan de cualquier tienda) */
    store: PackageStore | null;
    /** El nombre del chat, limpio («Mercado Libre») */
    chat: string;
    /** La paquetería del chat (Mercado Envíos, Estafeta…) */
    chatCarrier: string | null;
    /** Los últimos 4 de los números largos del mensaje: las paqueterías mandan la guía entera, sin decir «guía» */
    codes: string[];
}

interface KnownChat {
    store: PackageStore | null;
    carrier: string | null;
}

// Por el principio del nombre del chat (sin acentos, en minúsculas). Mercado Pago no: es de pagos
const CHATS: [RegExp, KnownChat][] = [
    [/^mercado ?libre\b/, { store: "mercadolibre", carrier: null }],
    [/^mercado ?envios\b/, { store: "mercadolibre", carrier: "Mercado Envíos" }],
    [/^amazon\b(?! (prime video|music|alexa|kindle|web services|aws)\b)/, { store: "amazon", carrier: null }],
    [/^estafeta\b/, { store: null, carrier: "Estafeta" }],
    [/^dhl\b/, { store: null, carrier: "DHL" }],
    [/^fedex\b/, { store: null, carrier: "FedEx" }],
    [/^ups\b/, { store: null, carrier: "UPS" }],
    [/^redpack\b/, { store: null, carrier: "Redpack" }],
    [/^paquetexpress\b/, { store: null, carrier: "Paquetexpress" }],
    [/^99 ?minutos\b/, { store: null, carrier: "99 Minutos" }],
    [/^j ?& ?t\b|^jt express\b/, { store: null, carrier: "J&T Express" }],
    [/^imile\b/, { store: null, carrier: "iMile" }],
    [/^ivoy\b/, { store: null, carrier: "iVoy" }],
    [/^sendex\b/, { store: null, carrier: "Sendex" }],
    [/^correos de mexico\b|^mexpost\b/, { store: null, carrier: "Correos de México" }],
    [/^castores\b/, { store: null, carrier: "Castores" }],
    [/^tres ?guerras\b/, { store: null, carrier: "Tresguerras" }],
];

const WHATSAPP = /^whats ?app\b/i;

/** De WhatsApp: por la app del teléfono («WhatsApp», «WhatsApp Business») o por la de Windows */
export const isWhatsApp = (n: Pick<DockNotification, "source" | "appId">) => WHATSAPP.test((n.source ?? "").trim()) || /whatsapp/i.test(n.appId ?? "");

/** «‎Mercado Libre (3 mensajes)» → «Mercado Libre» */
export function chatName(title: string): string {
    return title
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
        .replace(/\s*\(\d+ (?:mensajes?|messages?)\)\s*$/i, "")
        .replace(/^~\s*/, "")
        .replace(/[\s✓✔]+$/u, "")
        .trim();
}

/** La tienda o paquetería de un chat; null si es cualquier otro (no se lee) */
export function knownChat(name: string): KnownChat | null {
    const s = plain(chatName(name)).replace(/[^a-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
    for (const [re, chat] of CHATS) if (re.test(s)) return chat;
    return null;
}

const LINK = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+\.(?:com|mx|la|ly|me|link|app)(?:\.[a-z]{2})?\/\S*/gi;
// La publicidad que mandan esos mismos chats («¡Envío gratis en tus compras!»)
export const PROMO = /\b(descuentos?|ofertas?|promo(cion)?(es)?|cupon(es)?|envio gratis|aprovecha|rebajas?|buen fin|hot sale|black friday|cyber monday|meses sin intereses|msi|\d{1,2} ?% (de descuento|off)|hasta \d{1,2} ?%)\b/;
// Una guía, un número de envío: 8 o más letras y números con 6 cifras seguidas
const CODE = /(?<![a-z0-9])(?=[a-z0-9-]*\d{6})[a-z0-9][a-z0-9-]{7,39}(?![a-z0-9])/gi;

/** Qué dice un mensaje de un chat de una tienda o paquetería. null si es otro chat o no habla de un envío tuyo */
export function parseChatMessage(input: { chat: string; text: string; at: number }): ChatEvent | null {
    const known = knownChat(input.chat);
    if (!known) return null;
    // 📍 tu dirección: no se lee
    const lines = input.text.split(/\n+/).map((l) => l.trim()).filter((l) => l && !/^📍/u.test(l));
    const parts: string[] = [];
    for (const line of lines) {
        // El formato de WhatsApp (*negritas*, _cursivas_, ~tachado~), sin enlaces
        const text = line.replace(LINK, " ").replace(/[*_~`]+/g, "").trim();
        // 📦 el producto (Mercado Libre lo corta: «Lámpara De Escritorio...»), como lo manda el script de los correos
        const product = text.match(/^📦\uFE0F?\s*(.+)$/u);
        if (product) {
            parts.push(`Producto: ${product[1]}`);
            continue;
        }
        for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¡¿])/)) {
            const clean = sentence.replace(/^[^\p{L}\p{N}¡"“«]+/u, "").replace(/\s+/g, " ").trim();
            // Las preguntas no cuentan («¿Ya recibiste tu compra? Califícala»)
            if (clean.length > 1 && !clean.startsWith("¿") && !clean.endsWith("?")) parts.push(clean);
        }
    }
    const subject = parts.find((p) => !p.startsWith("Producto: "));
    if (!subject || PROMO.test(plain(parts.join(" ")))) return null;
    // La primera frase hace de asunto y las demás van como en los correos del script («· »)
    const update = parseShipping({ subject: subject.slice(0, 120), text: parts.join(" · "), at: input.at, chat: true });
    if (!update) return null;
    const codes = [...new Set([...lines.join("\n").matchAll(CODE)].map((m) => m[0].replace(/-/g, "").slice(-4).toUpperCase()))];
    return { ...update, store: known.store, chat: chatName(input.chat), chatCarrier: known.carrier, codes };
}

/**
 * Una notificación de WhatsApp de una tienda o paquetería: lo que dice del envío. null si no es de
 * WhatsApp, es de otro chat o no habla de un envío.
 */
export function parsePackageChat(n: DockNotification): ChatEvent | null {
    if (!isWhatsApp(n)) return null;
    let chat = chatName(n.title);
    let text = n.message;
    // Sin el chat en el título («WhatsApp»): «Mercado Libre: Hoy llega tu compra»
    if (!chat || WHATSAPP.test(chat)) {
        const m = text.match(/^([^:\n]{2,40}):\s+([\s\S]+)$/);
        if (!m) return null;
        [chat, text] = [m[1], m[2]];
    }
    // De la nube llega cuando el dock se conecta: cuenta la hora en que se mandó
    const at = n.sentAt !== undefined && n.sentAt <= n.receivedAt ? n.sentAt : n.receivedAt;
    return parseChatMessage({ chat, text, at });
}
