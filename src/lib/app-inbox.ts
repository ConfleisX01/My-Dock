// Apps por probar: lo que se envía desde el teléfono a un canal de ntfy (https://ntfy.sh) llega al
// dock aunque el teléfono no esté en la misma red. Aquí se entiende el mensaje («Obsidian - notas en
// markdown https://obsidian.md») y se arman las direcciones del canal.

export const DEFAULT_NTFY_SERVER = "https://ntfy.sh";
export const APP_INBOX_SOURCE = "Apps por probar";

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
// Separadores entre el nombre y la descripción: «Nombre - para qué», «Nombre: para qué»
const NAME_SEPARATOR = /\s+[-–—|]\s+|:\s+/;
const MAX_NAME = 80;
const MAX_NOTE = 500;

/** Mensaje de ntfy tal como llega por /sse o /json (solo lo que se usa) */
export interface NtfyMessage {
    id: string;
    time: number; // segundos
    event: string; // "message", "open", "keepalive"…
    title?: string;
    message?: string;
    click?: string;
}

export interface ParsedApp {
    name: string;
    note: string;
    link: string | null;
}

/** Solo enlaces http(s) (nunca file:, javascript:…). null si no es uno válido */
export function safeLink(raw: string | null | undefined): string | null {
    if (!raw) return null;
    try {
        const url = new URL(raw.trim().replace(/[).,;!?]+$/, "")); // signos pegados al final de una frase
        return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
    } catch {
        return null;
    }
}

const titleCase = (text: string) => text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** Un nombre a partir del enlace cuando el mensaje solo trae el enlace (compartir desde la tienda) */
export function nameFromLink(link: string): string {
    const url = new URL(link);
    const host = url.hostname.replace(/^www\./, "");
    // App Store: apps.apple.com/mx/app/obsidian-connected-notes/id1557175442
    const apple = url.pathname.match(/\/app\/([^/]+)\/id\d+/);
    if (host.endsWith("apple.com") && apple) return titleCase(decodeURIComponent(apple[1]).replace(/-/g, " "));
    // Google Play: play.google.com/store/apps/details?id=md.obsidian -> «obsidian»
    const playId = url.searchParams.get("id");
    if (host === "play.google.com" && playId) {
        const parts = playId.split(".").filter((p) => !["android", "app", "apps", "com", "org", "net", "io", "md"].includes(p));
        return titleCase((parts.at(-1) ?? playId).replace(/[_-]app$/i, "").replace(/[_-]/g, " "));
    }
    return host;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/**
 * Nombre, nota y enlace a partir de un mensaje. El título de ntfy, si lo hay, es el nombre; si no,
 * la primera línea («Nombre - para qué sirve»). El enlace es el de `click` o el primero del texto.
 */
export function parseAppMessage(title: string | undefined, message: string | undefined, click?: string): ParsedApp | null {
    const raw = (message ?? "").trim();
    const urls = raw.match(URL_RE) ?? [];
    const link = safeLink(click) ?? urls.map(safeLink).find(Boolean) ?? null;
    const text = raw.replace(URL_RE, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

    let name = (title ?? "").trim();
    let note = text;
    if (!name) {
        const [first, ...rest] = text.split("\n");
        if (link && /[:\-–—|]$/.test(first)) {
            // «Mira esta: <enlace>»: el texto presenta el enlace, el nombre sale del enlace
            name = nameFromLink(link);
            note = [first.replace(/\s*[:\-–—|]$/, ""), ...rest].join("\n").trim();
        } else {
            const split = first.split(NAME_SEPARATOR);
            name = split[0].trim();
            note = [split.slice(1).join(" - "), ...rest].filter(Boolean).join("\n").trim();
        }
    }
    if (!name && link) name = nameFromLink(link);
    if (!name) return null;
    return { name: clip(name, MAX_NAME), note: clip(note, MAX_NOTE), link };
}

/** Canal nuevo y difícil de adivinar: en ntfy.sh cualquiera que conozca el nombre puede leerlo y escribir */
export function newTopic(): string {
    const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `mydock-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")}`;
}

export const isValidTopic = (topic: string) => /^[-_A-Za-z0-9]{1,64}$/.test(topic);

/** «https://ntfy.sh/» -> «https://ntfy.sh»; null si no es una dirección http(s) */
export function normalizeServer(raw: string): string | null {
    const link = safeLink(raw || DEFAULT_NTFY_SERVER);
    return link ? link.replace(/\/+$/, "") : null;
}

/** Dirección del canal (también la página de ntfy para enviar desde el navegador del teléfono) */
export const topicUrl = (server: string, topic: string) => `${server}/${encodeURIComponent(topic)}`;

/** Flujo de mensajes (Server-Sent Events) desde el último que se vio o, si no hay, los guardados en el servidor */
export const streamUrl = (server: string, topic: string, since: string | null) =>
    `${topicUrl(server, topic)}/sse?since=${encodeURIComponent(since ?? "all")}`;
