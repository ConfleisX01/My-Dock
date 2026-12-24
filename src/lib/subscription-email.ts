import {
    addCycle, daysBetween, fold, isoDate, longDate, parseDate, formatMoney,
    type Currency, type Cycle, type Subscription, type SubscriptionIcon,
} from "@/lib/subscriptions";

// Los correos de las suscripciones (recibos, «se renovará el…», cambios de precio, fin de la prueba
// gratis). Los busca en Gmail un Apps Script (scripts/apps-script/suscripciones-correo.gs) y los
// manda por dock-send con el origen «Correo» y un mensaje así:
//
//   [netflix.com|2026-12-20|Netflix] Tu suscripción se renovará el 23 de enero. Total: $299.00 MXN
//
// (dominio del remitente | fecha del correo | nombre del remitente) y, después, solo las frases
// con montos o palabras clave. Aquí se entienden; lo que no se entiende se ignora.

export const EMAIL_SOURCE = "Correo";

export type EmailKind = "receipt" | "renewal" | "price" | "trial" | "canceled";

export const EMAIL_KIND_LABEL: Record<EmailKind, string> = {
    receipt: "Recibo de pago",
    renewal: "Próxima renovación",
    price: "Cambio de precio",
    trial: "Fin de la prueba gratis",
    canceled: "Cancelada",
};

export interface EmailEvent {
    kind: EmailKind;
    name: string;
    icon: SubscriptionIcon;
    color: string;
    /** El servicio es uno de los conocidos (si no, el nombre sale del remitente) */
    known: boolean;
    amount: number | null;
    currency: Currency;
    /** El próximo cobro (o el fin de la prueba), si el correo lo dice */
    date: string | null;
    cycle: Cycle | null;
    trialDays: number | null;
    /** El día del correo */
    receivedOn: string;
}

// --- Los servicios conocidos ----------------------------------------------------------------------

interface Service {
    domain: RegExp;
    name: string;
    icon: SubscriptionIcon;
    color: string;
    /** Para remitentes que mandan de todo (Google, Apple, Amazon…): solo si el texto lo dice */
    text?: RegExp;
}

const SERVICES: Service[] = [
    { domain: /netflix/, name: "Netflix", icon: "tv", color: "#d6234f" },
    { domain: /spotify/, name: "Spotify", icon: "music", color: "#14813f" },
    { domain: /disneyplus|disney/, name: "Disney+", icon: "tv", color: "#1e40af" },
    { domain: /^(max|hbomax)\./, name: "Max", icon: "tv", color: "#2563eb" },
    { domain: /primevideo|amazon/, name: "Prime Video", icon: "tv", color: "#0e8a8a", text: /prime video/ },
    { domain: /amazon/, name: "Amazon Prime", icon: "package", color: "#0e8a8a", text: /amazon prime|membresia prime|prime membership/ },
    { domain: /apple/, name: "iCloud+", icon: "cloud", color: "#2563eb", text: /icloud/ },
    { domain: /apple/, name: "Apple Music", icon: "music", color: "#d6234f", text: /apple music/ },
    { domain: /apple/, name: "Apple TV+", icon: "tv", color: "#3f3f46", text: /apple tv/ },
    { domain: /apple/, name: "Apple One", icon: "sparkles", color: "#3f3f46", text: /apple one/ },
    { domain: /youtube|google/, name: "YouTube Premium", icon: "tv", color: "#d6234f", text: /youtube (premium|music)/ },
    { domain: /google/, name: "Google One", icon: "cloud", color: "#2563eb", text: /google one/ },
    { domain: /xbox|microsoft/, name: "Xbox Game Pass", icon: "gamepad", color: "#14813f", text: /game pass/ },
    { domain: /microsoft|office/, name: "Microsoft 365", icon: "cloud", color: "#e0581a", text: /microsoft 365|office 365/ },
    { domain: /playstation|sony/, name: "PlayStation Plus", icon: "gamepad", color: "#2563eb", text: /playstation plus|ps plus/ },
    { domain: /nintendo/, name: "Nintendo Switch Online", icon: "gamepad", color: "#d6234f" },
    { domain: /crunchyroll/, name: "Crunchyroll", icon: "tv", color: "#e0581a" },
    { domain: /paramount/, name: "Paramount+", icon: "tv", color: "#2563eb" },
    { domain: /^vix\./, name: "ViX", icon: "tv", color: "#e0581a" },
    { domain: /openai|chatgpt/, name: "ChatGPT Plus", icon: "bot", color: "#0e8a8a" },
    { domain: /anthropic|claude/, name: "Claude", icon: "bot", color: "#c2410c" },
    { domain: /github/, name: "GitHub", icon: "bot", color: "#3f3f46" },
    { domain: /adobe/, name: "Adobe", icon: "sparkles", color: "#d6234f" },
    { domain: /canva/, name: "Canva", icon: "sparkles", color: "#7c3aed" },
    { domain: /notion/, name: "Notion", icon: "news", color: "#3f3f46" },
    { domain: /dropbox/, name: "Dropbox", icon: "cloud", color: "#2563eb" },
    { domain: /duolingo/, name: "Duolingo", icon: "sparkles", color: "#14813f" },
    { domain: /mercadolibre|mercadopago/, name: "Meli+", icon: "package", color: "#d99a0b", text: /meli\+|meli plus|nivel 6/ },
    { domain: /rappi/, name: "Rappi Pro", icon: "package", color: "#e0581a", text: /rappi ?pro/ },
    { domain: /uber/, name: "Uber One", icon: "package", color: "#3f3f46", text: /uber one/ },
    { domain: /smartfit/, name: "Smart Fit", icon: "dumbbell", color: "#d99a0b" },
];

// --- Montos ----------------------------------------------------------------------------------------

interface Found<T> {
    value: T;
    index: number;
}

const MONEY = /(us\$|usd\s?|mxn\s?|\$)\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(\s?(?:mxn|usd|m\.n\.))?|(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})\s?(mxn|usd|pesos)/g;

function amounts(text: string): Found<{ amount: number; currency: Currency }>[] {
    const out: Found<{ amount: number; currency: Currency }>[] = [];
    for (const m of text.matchAll(MONEY)) {
        const number = m[2] ?? m[4];
        const amount = Number(number.replace(/,/g, ""));
        if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) continue;
        const usd = /us/.test(m[1] ?? "") || /usd/.test(m[3] ?? "") || /usd/.test(m[5] ?? "");
        out.push({ value: { amount, currency: usd ? "USD" : "MXN" }, index: m.index });
    }
    return out;
}

/** El primero que va después de alguna de estas palabras (a menos de `within` caracteres) */
function after<T>(text: string, found: Found<T>[], words: RegExp, within = 60): T | null {
    for (const w of text.matchAll(new RegExp(words.source, "g"))) {
        const end = w.index + w[0].length;
        const hit = found.find((f) => f.index >= end && f.index - end <= within);
        if (hit) return hit.value;
    }
    return null;
}

// --- Fechas ----------------------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
    enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
    ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
    jan: 1, apr: 4, aug: 8, dec: 12,
};
const MONTH = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

const DATE_PATTERNS: { re: RegExp; parts: (m: RegExpMatchArray) => [number | null, number, number] }[] = [
    // 2026-01-23
    { re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, parts: (m) => [Number(m[1]), Number(m[2]), Number(m[3])] },
    // 23 de enero de 2026 · 23 de enero · 23 ene 2026 · 23-ene-2026
    { re: new RegExp(`\\b(\\d{1,2})(?:\\s+de\\s+|[\\s-]+)(${MONTH})\\.?(?:(?:\\s+de\\s+|\\s+del\\s+|[\\s,-]+)(\\d{4}))?\\b`, "g"), parts: (m) => [m[3] ? Number(m[3]) : null, MONTHS[m[2]], Number(m[1])] },
    // January 23, 2026
    { re: new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2}),?(?:\\s+(\\d{4}))?\\b`, "g"), parts: (m) => [m[3] ? Number(m[3]) : null, MONTHS[m[1]], Number(m[2])] },
    // 23/01/2026 (día primero, como en México)
    { re: /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g, parts: (m) => [Number(m[3].length === 2 ? `20${m[3]}` : m[3]), Number(m[2]), Number(m[1])] },
];

function dates(text: string, receivedOn: string): Found<string>[] {
    const ref = parseDate(receivedOn);
    const out: Found<string>[] = [];
    for (const { re, parts } of DATE_PATTERNS) {
        for (const m of text.matchAll(re)) {
            const [y, month, day] = parts(m);
            if (!month || month > 12 || day < 1 || day > 31) continue;
            // Sin año: el más cercano a la fecha del correo (en diciembre, «5 de enero» es del año que viene)
            let year = y ?? ref.getFullYear();
            if (y === null && month - (ref.getMonth() + 1) < -6) year += 1;
            const d = new Date(year, month - 1, day);
            if (d.getMonth() !== month - 1) continue; // 31 de febrero
            out.push({ value: isoDate(d), index: m.index });
        }
    }
    return out.sort((a, b) => a.index - b.index);
}

// --- El correo ------------------------------------------------------------------------------------

const HEADER = /^\[([^|\]]*)\|(\d{4}-\d{2}-\d{2})\|([^\]]*)\]\s*/;

/** Lo que manda el script: dominio, fecha, remitente y el extracto. null si no tiene esa forma */
export function splitEmailMessage(message: string): { domain: string; date: string; sender: string; text: string } | null {
    const m = message.match(HEADER);
    if (!m) return null;
    return { domain: m[1].trim().toLowerCase(), date: m[2], sender: m[3].trim(), text: message.slice(m[0].length) };
}

const SUBSCRIPTION_CONTEXT = /suscripcion|membresia|\bplan\b|premium|renov|prueba gratis|subscription|membership|renew|trial/;
const CANCELED = /(cancelaste|has cancelado|se cancelo|se ha cancelado|cancelamos|fue cancelada|cancelacion de tu (suscripcion|membresia|plan)|subscription (has been |was )?cancel+ed|you(?:'ve| have) cancel+ed)/;
const TRIAL = /(prueba gratis|prueba gratuita|periodo de prueba|free trial|\btrial\b)/;
const TRIAL_END = /(termina|terminara|finaliza|finalizara|vence|vencera|acaba|expira|ends?\b|ending|expires?)/;
const PRICE = /(nuevo precio|cambio de precio|cambio en (el|tu) precio|actualizacion de (precio|tarifa)|precio (de tu (suscripcion|plan) )?(cambiara|aumentara|subira|se actualizara)|aumento de precio|ajuste de precio|price (change|increase|update)|new price)/;
const RECEIPT = /(recibo|factura|comprobante|pago (recibido|realizado|procesado|exitoso|confirmado|aprobado)|gracias por tu (pago|compra)|hemos (cobrado|recibido tu pago)|se (realizo|ha realizado) (el|tu) (cobro|pago|cargo)|tu suscripcion se (ha )?renovo|se ha renovado|receipt|invoice|payment (received|confirmed|successful)|thanks for your payment)/;
const RENEWAL = /(se renovara|renovara automaticamente|proxima renovacion|proximo (cobro|cargo|pago)|fecha de renovacion|se (te )?cobrara|te cobraremos|will (automatically )?renew|renews on|upcoming (payment|renewal)|recordatorio de (renovacion|pago))/;
const NEXT_DATE_WORDS = /(proxim[oa] (cobro|cargo|pago|renovacion|facturacion)|siguiente (cobro|pago)|se renovara|renovara|renueva|se cobrara|te cobraremos|vence|termina|finaliza|a partir del?|next (billing|payment|charge)|renews?( on)?|will renew|ends?( on)?)/;
const NEW_PRICE_WORDS = /(nuevo precio( sera)?( de)?|pasara a|cambiara a|aumentara a|subira a|sera de|nueva tarifa( de)?|new price( of| is)?|(will )?(increase|change) to)/;
const AMOUNT_WORDS = /(total|importe|monto|cargo|cobro|precio|tarifa|pagaste|pagaras|amount|charged|price)/;
const AFTER_TRIAL_WORDS = /(luego|despues|a partir|then|after|tras)/;

function cycleOf(text: string): Cycle | null {
    if (/(anual|al ano|por ano|\/ano|cada ano|yearly|annual|per year|\/year)/.test(text)) return "yearly";
    if (/(semanal|a la semana|por semana|weekly|per week)/.test(text)) return "weekly";
    if (/(mensual|al mes|por mes|\/mes|cada mes|monthly|per month|\/month|\/mo\b)/.test(text)) return "monthly";
    return null;
}

function trialDaysOf(text: string): number | null {
    const m = text.match(/prueba (?:gratis |gratuita )?de (\d{1,3}) dias|(\d{1,3}) dias (?:de prueba|gratis)|(\d{1,3})[- ]day (?:free )?trial/);
    const n = m ? Number(m[1] ?? m[2] ?? m[3]) : null;
    if (n && n >= 1 && n <= 365) return n;
    if (/(un|1) mes (gratis|de prueba)|prueba (gratis |gratuita )?de (un|1) mes|(one|1)[- ]month (free )?trial/.test(text)) return 30;
    return null;
}

/** «Equipo de Netflix <info@netflix.com>» → «Netflix»; si no hay nombre, el del dominio */
function senderName(sender: string, domain: string) {
    const clean = sender.replace(/["']/g, "").replace(/<.*>/, "").replace(/^(el )?equipo de /i, "").replace(/\b(no-?reply|noreply|info|notificaciones|notifications)\b/gi, "").trim();
    if (clean.length >= 2 && clean.length <= 40) return clean;
    const base = domain.split(".")[0] ?? "";
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Suscripción";
}

/** Qué dice un correo de suscripción. null si no es de una (o no se entiende) */
export function parseSubscriptionEmail(input: { subject: string; text: string; domain: string; sender: string; date: string }): EmailEvent | null {
    const all = fold(`${input.subject}\n${input.text}`);
    // fold quita los símbolos: los montos y las fechas se leen del texto sin acentos, con ellos
    const raw = `${input.subject}\n${input.text}`.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ");
    const domain = input.domain.toLowerCase();

    const service = SERVICES.find((s) => s.domain.test(domain) && (!s.text || s.text.test(raw)));
    // Los remitentes «de todo» sin un servicio reconocido no cuentan (una compra en Amazon no es una suscripción)
    if (!service && SERVICES.some((s) => s.text && s.domain.test(domain))) return null;
    if (!service && !SUBSCRIPTION_CONTEXT.test(all)) return null;

    let kind: EmailKind | null = null;
    if (CANCELED.test(raw)) kind = "canceled";
    else if (TRIAL.test(raw) && TRIAL_END.test(raw)) kind = "trial";
    else if (PRICE.test(raw)) kind = "price";
    else if (RECEIPT.test(raw)) kind = "receipt";
    else if (RENEWAL.test(raw)) kind = "renewal";
    if (!kind) return null;

    const money = amounts(raw);
    const days = dates(raw, input.date);
    const future = days.filter((d) => daysBetween(input.date, d.value) >= 0);

    let pick: { amount: number; currency: Currency } | null;
    if (kind === "price") {
        // «de $199 a $219»: el segundo
        const fromTo = raw.match(/de (?:us\$|\$)\s?[\d,]+(?:\.\d{1,2})?(?:\s?(?:mxn|usd))? a ((?:us\$|\$)\s?[\d,]+(?:\.\d{1,2})?)/);
        const second = fromTo ? amounts(fromTo[1])[0]?.value ?? null : null;
        pick = after(raw, money, NEW_PRICE_WORDS)
            ?? second
            ?? (money.length ? money.reduce((a, b) => (b.value.amount > a.value.amount ? b : a)).value : null);
    } else if (kind === "trial") {
        pick = after(raw, money, AFTER_TRIAL_WORDS, 80) ?? after(raw, money, AMOUNT_WORDS) ?? money[0]?.value ?? null;
    } else {
        pick = after(raw, money, AMOUNT_WORDS) ?? money[0]?.value ?? null;
    }

    // El próximo cobro: la fecha después de «se renovará», «próximo cobro»…; en los avisos, la primera que no pasó
    let date = after(raw, future, NEXT_DATE_WORDS, 40);
    if (!date && kind !== "receipt" && kind !== "canceled") date = future[0]?.value ?? null;

    return {
        kind,
        name: service?.name ?? senderName(input.sender, domain),
        icon: service?.icon ?? "card",
        color: service?.color ?? "#3f3f46",
        known: !!service,
        amount: pick?.amount ?? null,
        currency: pick?.currency ?? "MXN",
        date,
        cycle: cycleOf(raw),
        trialDays: kind === "trial" ? trialDaysOf(raw) : null,
        receivedOn: input.date,
    };
}

/** Para la prueba de Configuración y el historial: «Netflix · Recibo de pago · $299.00 · próximo cobro…» */
export function describeEmailEvent(event: EmailEvent) {
    return [
        event.name,
        EMAIL_KIND_LABEL[event.kind],
        event.amount !== null ? formatMoney(event.amount, event.currency) : null,
        event.date ? `${{ trial: "termina", canceled: "acceso hasta" }[event.kind as string] ?? "próximo cobro"}: ${longDate(event.date).toLowerCase()}` : null,
        event.cycle ? { weekly: "semanal", monthly: "mensual", yearly: "anual" }[event.cycle] : null,
        event.trialDays ? `prueba de ${event.trialDays} días` : null,
    ].filter(Boolean).join(" · ");
}

// --- Qué cambia en tus suscripciones ----------------------------------------------------------------

/** «Netflix» ↔ «NETFLIX», «iCloud+» ↔ «iCloud», «Spotify Premium» ↔ «Spotify» */
export function sameService(a: string, b: string) {
    const x = fold(a), y = fold(b);
    if (x.length < 2 || y.length < 2) return false;
    if (x === y || x.includes(y) || y.includes(x)) return true;
    const [fx] = x.split(" "), [fy] = y.split(" ");
    return fx.length >= 4 && fx === fy;
}

export interface EmailSuggestion {
    id: string;
    kind: EmailKind;
    name: string;
    icon: SubscriptionIcon;
    color: string;
    amount: number | null;
    currency: Currency;
    cycle: Cycle | null;
    /** El próximo cobro si el correo lo dice (si no, se calcula desde el recibo, o lo pones tú) */
    nextCharge: string | null;
    trialDays: number | null;
    seenAt: number;
}

/**
 * Lo que hace un correo: cambiar una de tus suscripciones (`update`) o proponer una nueva
 * (`suggestion`), o nada. Se puede aplicar dos veces sin efecto (el dock puede recibir el mismo
 * correo de nuevo si no pudo marcarlo como entregado).
 */
export function applyEmailEvent(subs: Subscription[], event: EmailEvent, today: string): { update?: Subscription; suggestion?: Omit<EmailSuggestion, "id" | "seenAt"> } {
    const sub = subs.find((s) => sameService(s.name, event.name));
    const futureDate = event.date && daysBetween(today, event.date) >= 0 ? event.date : null;

    if (!sub) {
        if (event.kind === "canceled" || (event.amount === null && !futureDate)) return {};
        const nextCharge = futureDate ?? (event.kind === "receipt" && event.cycle ? addCycle(event.receivedOn, event.cycle) : null);
        const { kind, name, icon, color, amount, currency, cycle, trialDays } = event;
        return { suggestion: { kind, name, icon, color, amount, currency, cycle, trialDays, nextCharge: nextCharge && daysBetween(today, nextCharge) >= 0 ? nextCharge : null } };
    }

    let next: Subscription = { ...sub };
    const setDate = (date: string) => {
        if (date === next.nextCharge) return;
        next = { ...next, nextCharge: date, notified: [], snoozedUntil: undefined };
    };
    const setAmount = (amount: number | null, raise = true) => {
        if (amount === null || event.currency !== sub.currency || Math.abs(amount - next.amount) < 0.005) return;
        next = { ...next, previousAmount: raise ? next.amount : undefined, amount };
    };

    switch (event.kind) {
        case "canceled":
            next = { ...next, paused: true };
            break;
        case "receipt":
            setAmount(event.amount);
            next.trialDays = undefined;
            if (futureDate) setDate(futureDate);
            // Sin fecha: si el cobro era por estos días, pasa al siguiente (no si ya lo pasó Nu)
            else if (Math.abs(daysBetween(event.receivedOn, next.nextCharge)) <= 5) setDate(addCycle(next.nextCharge, next.cycle));
            break;
        case "renewal":
            setAmount(event.amount);
            if (futureDate) setDate(futureDate);
            break;
        case "price":
            setAmount(event.amount);
            break;
        case "trial":
            next.trialDays = event.trialDays ?? next.trialDays ?? 7;
            setAmount(event.amount, false);
            if (futureDate) setDate(futureDate);
            break;
    }
    if (event.cycle && event.kind !== "trial") next.cycle = event.cycle;

    const changed = JSON.stringify(next) !== JSON.stringify(sub);
    return changed ? { update: next } : {};
}
