import type { DockNotification } from "@/types/notification";

// Movimientos del banco: de un aviso de la app del banco (reenviado desde el teléfono o de Windows)
// se sacan el monto, el tipo de operación y con quién fue, para la tarjeta del centro de la
// pantalla (src/alert/BankCard.tsx) y para tus gastos (src/lib/expenses.ts). Nu y Klar (México).
//
// Ni Nu ni Klar publican el texto exacto de sus avisos, así que no se busca una frase fija: se reconoce el
// monto ($1,234.56, MXN, USD…), el verbo (compraste, recibiste, enviaste…) y el comercio o la
// persona (lo que va después de «en», «de» o «a»). Un aviso sin monto, o con monto pero de
// publicidad o un recordatorio («tu pago vence…»), sigue siendo un aviso normal. La excepción es
// una tarjeta temporal que expiró: no trae monto.

export type BankId = "nu" | "klar";

export interface BankProfile {
    id: BankId;
    name: string;
    /** Color de la tarjeta: el del banco */
    color: string;
    /** Un poco más claro y más oscuro, para el degradado */
    light: string;
    dark: string;
    /** Nombres con los que llega su app ("source" del aviso) */
    sources: RegExp;
    /** Cómo sale en el aviso de otro banco (sin tildes ni mayúsculas): «Enviaste $500 a Klar» es entre tus cuentas */
    aliases: string[];
}

export const BANKS: Record<BankId, BankProfile> = {
    nu: {
        id: "nu",
        name: "Nu",
        color: "#820ad1",
        light: "#a43df0",
        dark: "#5c0699",
        // En Android la app se llama «Nubank» desde que Nu México es banco (antes «Nu»)
        sources: /^(nu|nubank|nu m[eé]xico|nu bank)$/i,
        aliases: ["nu", "nubank", "nu mexico", "nu bank"],
    },
    klar: {
        id: "klar",
        name: "Klar",
        // Grafito, casi negro: el de su app y su tarjeta
        color: "#2b2b31",
        light: "#4d4d57",
        dark: "#0f0f12",
        sources: /^(klar|klar m[eé]xico|klar bank)$/i,
        aliases: ["klar"],
    },
};

/** Cuánto llevas del presupuesto de la categoría (src/lib/expenses.ts), para la tarjeta */
export interface BudgetLine {
    name: string;
    spent: number;
    limit: number;
}

export type MovementKind =
    | "purchase" // compra con tarjeta
    | "verify" // compra que hay que confirmar en la app
    | "declined" // compra rechazada
    | "received" // te llegó dinero
    | "sent" // enviaste dinero
    | "charge" // cargo o cobro (domiciliación, suscripción)
    | "withdrawal" // retiro en cajero
    | "refund" // reembolso o devolución
    | "card-payment" // pagaste tu tarjeta
    | "yield" // rendimientos (Cajitas)
    | "card-expired"; // expiró una tarjeta temporal (sin monto)

/** Lo que se muestra en la tarjeta (viaja a la ventana de la tarjeta: solo datos) */
export interface BankMovement {
    bank: BankId;
    kind: MovementKind;
    /** null solo en card-expired */
    amount: number | null;
    currency: "MXN" | "USD";
    /** Comercio o persona («OXXO», «Ana López»); null si el aviso no lo dice */
    counterpart: string | null;
    /** «Tarjeta de crédito •1234», «SPEI»… */
    detail: string | null;
    /** El aviso tal cual, por si la tarjeta no lo entendió del todo */
    text: string;
    receivedAt: number;
}

export interface BankAlert extends BankMovement {
    durationMs: number;
    /** De la prueba de Configuración: no es un movimiento real */
    test?: boolean;
    /** Lo que llevas gastado este mes en su categoría, si le pusiste presupuesto */
    budget?: BudgetLine;
}

/** Cómo se cuenta cada tipo: etiqueta corta, la frase de encima del monto y hacia dónde va el dinero */
export const MOVEMENT_KINDS: Record<MovementKind, { label: string; headline: string; flow: "in" | "out" | "none" }> = {
    purchase: { label: "Compra", headline: "Compraste", flow: "out" },
    verify: { label: "Confírmala en la app", headline: "¿Reconoces esta compra?", flow: "none" },
    declined: { label: "Rechazada", headline: "Compra rechazada", flow: "none" },
    received: { label: "Transferencia recibida", headline: "Recibiste", flow: "in" },
    sent: { label: "Transferencia enviada", headline: "Enviaste", flow: "out" },
    charge: { label: "Cargo", headline: "Te cobraron", flow: "out" },
    withdrawal: { label: "Retiro", headline: "Retiraste", flow: "out" },
    refund: { label: "Reembolso", headline: "Te devolvieron", flow: "in" },
    "card-payment": { label: "Pago de tarjeta", headline: "Pagaste tu tarjeta", flow: "out" },
    yield: { label: "Rendimiento", headline: "Ganaste", flow: "in" },
    "card-expired": { label: "Tarjeta temporal", headline: "Tu tarjeta temporal expiró", flow: "none" },
};

/** Sin tildes ni mayúsculas, para comparar */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** El banco de un aviso, por el nombre de su app */
export function bankOf(notification: Pick<DockNotification, "source" | "appId">): BankProfile | null {
    const source = (notification.source ?? "").trim();
    return Object.values(BANKS).find((bank) => bank.sources.test(source)) ?? null;
}

// Publicidad, recordatorios y avisos de la cuenta: traen montos pero no son un movimiento
const NOT_A_MOVEMENT =
    /\b(vence|vencimiento|recuerda|recordatorio|fecha limite|limite de pago|pago minimo|pago para no generar|estado de cuenta|aprovecha|oferta|promocion|gana hasta|hasta \$|meses sin intereses|msi|solicita|preaprobad|aumento de limite|limite de credito)/;

// En orden: lo más concreto primero («compra rechazada» antes que «compra»)
const KINDS: [MovementKind, RegExp][] = [
    ["verify", /reconoces|fuiste tu|confirma(r)? (tu|la|esta) compra|valida(r)? (tu|la|esta) compra|validacion de (tu |la )?compra|aprueba(r)? (la|esta) compra|estas (haciendo|intentando)/],
    ["declined", /rechazad|declinad|no (fue|pudo ser) aprobad|no se (pudo|aprobo)|no paso|fondos insuficientes/],
    ["refund", /reembolso|devolucion|te devolvi|bonificacion|cashback|contracargo/],
    ["received", /recibiste|te (depositaron|enviaron|transfirieron|llego|pagaron)|deposito recibido|transferencia recibida|recibimos tu (deposito|transferencia)|(llego|cayo) (tu|un|una|el) (dinero|deposito|transferencia|pago)|ingreso|abono a tu cuenta|te mando|te envio|te transfirio/],
    ["sent", /enviaste|transferiste|mandaste|transferencia (enviada|realizada|exitosa)|envio (de dinero )?exitoso|envio realizado/],
    ["withdrawal", /retiro|retiraste|cajero/],
    ["card-payment", /pago (de|a) (tu )?tarjeta|pago (de )?\$?[\d,.]+( mxn)? a (tu )?tarjeta|pagaste (tu )?tarjeta|recibimos tu pago|tu pago (fue|ha sido) (recibido|aplicado)/],
    ["charge", /cargo|cobro|cobramos|te cobraron|domiciliacion|suscripcion|recurrente/],
    ["purchase", /compra|compraste|pagaste|pago (en|con)|(hiciste|realizaste) (un|una) pago|pago (realizado|exitoso|aprobado)|pago de servicio|gastaste|usaste tu tarjeta|aprobad/],
    // Las Cajitas de Nu y la inversión de Klar
    ["yield", /rendimiento|cajitas? (generaron|genero)|generaste|ganaste|intereses|tu inversion|ganancias?/],
];

// Una tarjeta temporal (dura 24 horas) que ya no sirve. «Expira en 1 hora» es un aviso previo: no cuenta
const TEMPORARY_CARD = /tarjeta (virtual )?temporal/;
const EXPIRED =
    /\b(expiro|expirada|ha expirado|caduco|caducada|ha caducado|vencio|vencida|ha vencido|(termino|perdio) su vigencia|se (elimino|borro|desactivo|cancelo)|fue (eliminada|borrada|desactivada|cancelada)|ya no (esta disponible|funciona|es valida|se puede usar|puede usarse)|dejo de funcionar)\b/;

// Una «compra» en un servicio de suscripción es un cobro (streaming, nube, gimnasio, internet…)
const SUBSCRIPTIONS =
    /netflix|spotify|disney|hbo|prime ?video|amazon prime|youtube|crunchyroll|paramount|\bvix\b|deezer|tidal|apple\.com\/bill|icloud|google one|game ?pass|playstation plus|ps plus|nintendo (switch )?online|chatgpt|openai|anthropic|claude\.ai|adobe|microsoft 365|office 365|canva|notion|github|patreon|duolingo|audible|uber one|rappi pro|smart ?fit|sport ?city|totalplay|izzi|telmex|megacable|starlink/;

const AMOUNT_PREFIXED = /(US\$|USD|MXN|MX\$)?\s?\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s?(MXN|USD|pesos|d[oó]lares)\b)?/gi;

interface FoundAmount {
    amount: number;
    currency: "MXN" | "USD";
    start: number;
    end: number;
}

/** El primer monto con moneda («$1,234.56», «MXN 50», «20.00 USD»); un número suelto no cuenta */
export function findAmount(text: string): FoundAmount | null {
    for (const match of text.matchAll(AMOUNT_PREFIXED)) {
        const [whole, prefix, int, cents, suffix] = match;
        const hasDollar = whole.includes("$");
        if (!prefix && !hasDollar && !suffix) continue; // «12 de marzo», «terminación 1234»
        const amount = Number(int.replace(/,/g, "") + (cents ? `.${cents.padEnd(2, "0")}` : ""));
        if (!Number.isFinite(amount) || amount <= 0) continue;
        const usd = /us|d[oó]lar/i.test(`${prefix ?? ""} ${suffix ?? ""}`);
        return { amount, currency: usd ? "USD" : "MXN", start: match.index ?? 0, end: (match.index ?? 0) + whole.length };
    }
    return null;
}

// Hasta dónde llega el nombre de un comercio o persona
// (un punto pegado no corta: «NETFLIX.COM»)
const STOP = /\s+(?:con|por|el d[ií]a|el\s+\d|desde|mediante|v[ií]a|usando|a las|hoy|ayer|en tu|de tu|a tu|para|y|ya|fue|ha)\b|[.!?;,](?=\s|$)|[\n(?¿!¡]|\s+[-–]\s+/i;
// Lo que no es un comercio ni una persona («LA COMER» sí lo es)
const NOT_A_NAME = /^(tu|su|mi|tus|sus)\b|^(la|el|una?|esta|este) (tarjeta|cuenta|app|compra|transferencia|operacion)|^(nu|nubank|klar|cuenta|tarjeta|app|linea|internet|meses)\b|^las\s+\d|^(el |un )?(cajero( automatico)?|atm)$|^[\d$]/;

function nameAfter(text: string, preposition: RegExp): string | null {
    for (const match of text.matchAll(preposition)) {
        let rest = text.slice((match.index ?? 0) + match[0].length);
        rest = rest.replace(/^(el comercio|la tienda|el establecimiento|el negocio)\s+/i, "");
        const cut = rest.search(STOP);
        const name = (cut === -1 ? rest : rest.slice(0, cut)).trim().replace(/[:"“”]+$/g, "");
        if (name.length >= 2 && name.length <= 40 && /\p{L}/u.test(name) && !NOT_A_NAME.test(fold(name))) return name;
    }
    return null;
}

/** Con quién fue: el comercio de una compra, quién te envió o a quién enviaste */
function counterpartOf(kind: MovementKind, text: string, amount: FoundAmount): string | null {
    const after = text.slice(amount.end);
    const before = text.slice(0, amount.start);
    switch (kind) {
        case "received":
            return nameAfter(after, /\bde\s+/gi) ?? nameAfter(before, /\bde\s+/gi) ?? before.match(/(?:^|[.:!]\s*)([\p{L} .]{2,40}?)\s+te\s+(envi[oó]|transfiri[oó]|deposit[oó]|mand[oó])/iu)?.[1]?.trim() ?? null;
        case "sent":
            return nameAfter(after, /\ba\s+/gi) ?? nameAfter(before, /\ba\s+/gi);
        case "card-payment":
        case "yield":
            return null;
        default:
            return (
                nameAfter(after, /\ben\s+/gi) ??
                nameAfter(after, /\bde\s+/gi) ??
                nameAfter(before, /\ben\s+/gi) ??
                nameAfter(before, /\bde\s+(?!\$)/gi) ??
                // «Realizaste un pago de $350.00 a CFE»
                (kind === "purchase" || kind === "charge" ? nameAfter(after, /\ba\s+/gi) : null)
            );
    }
}

// Con qué tarjeta: lo más concreto primero
const CARDS: [RegExp, string][] = [
    [TEMPORARY_CARD, "Tarjeta temporal"],
    [/tarjeta (de )?credito/, "Tarjeta de crédito"],
    [/tarjeta (de )?debito|\bdebito\b/, "Tarjeta de débito"],
    [/tarjeta virtual/, "Tarjeta virtual"],
    [/tarjeta/, "Tarjeta"],
];

/** Con qué fue: la tarjeta (y su terminación) o la cuenta */
function detailOf(text: string): string | null {
    const t = fold(text);
    const card = CARDS.find(([re]) => re.test(t))?.[1] ?? null;
    const ending = text.match(/(?:terminaci[oó]n|terminada en|con final(?: en)?|final|[•*]+)\s*(\d{4})\b/i)?.[1];
    const parts = [card ?? (ending ? "Tarjeta" : null), ending ? `•${ending}` : null].filter(Boolean).join(" ");
    if (parts) return parts;
    if (/\bspei\b/.test(t)) return "SPEI";
    if (/cajita/.test(t)) return "Cajitas";
    if (/\bcodi\b/.test(t)) return "CoDi";
    return null;
}

/** Lee un aviso de texto: el movimiento, o null si no lo es */
export function parseMovementText(bank: BankId, title: string, message: string, receivedAt = Date.now()): BankMovement | null {
    const text = [title, message].map((s) => s.trim()).filter(Boolean).join("\n");
    const folded = fold(text);
    if (TEMPORARY_CARD.test(folded) && EXPIRED.test(folded)) {
        return { bank, kind: "card-expired", amount: null, currency: "MXN", counterpart: null, detail: detailOf(text), text, receivedAt };
    }
    const amount = findAmount(text);
    if (!amount || NOT_A_MOVEMENT.test(folded)) return null;
    let kind = KINDS.find(([, re]) => re.test(folded))?.[0];
    if (!kind) return null;
    const counterpart = counterpartOf(kind, text, amount);
    if (kind === "purchase" && counterpart && SUBSCRIPTIONS.test(fold(counterpart))) kind = "charge";
    return {
        bank,
        kind,
        amount: amount.amount,
        currency: amount.currency,
        counterpart,
        detail: detailOf(text),
        text,
        receivedAt,
    };
}

/** El movimiento de una notificación, si es de un banco y lo describe */
export function parseBankMovement(notification: DockNotification): BankMovement | null {
    const bank = bankOf(notification);
    if (!bank) return null;
    return parseMovementText(bank.id, notification.title, notification.message, notification.receivedAt);
}

/** «$1,234.56» (en USD también con $; la moneda va aparte) */
export function formatAmount(amount: number) {
    return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", currencyDisplay: "narrowSymbol" }).format(amount);
}

/** Avisos de ejemplo, como los de Nu y Klar, para la prueba de Configuración */
export const SAMPLES: { id: string; label: string; title: string; message: string }[] = [
    { id: "purchase", label: "Compra", title: "Compra aprobada", message: "Compraste $1,249.00 en AMAZON MX con tu tarjeta de crédito terminación 4821." },
    { id: "received", label: "Te enviaron", title: "Recibiste una transferencia", message: "Recibiste $3,500.00 de ANA LOPEZ GARCIA por SPEI." },
    { id: "sent", label: "Enviaste", title: "Transferencia enviada", message: "Enviaste $480.00 a Carlos Ruiz por SPEI." },
    { id: "charge", label: "Cargo", title: "Cargo recurrente", message: "Se realizó un cargo de $299.00 de NETFLIX.COM a tu tarjeta de crédito." },
    { id: "declined", label: "Rechazada", title: "Compra rechazada", message: "Tu compra de $2,999.00 en STEAMGAMES.COM fue rechazada por fondos insuficientes." },
    { id: "verify", label: "Confirmar", title: "¿Reconoces esta compra?", message: "¿Estás haciendo una compra de $8,450.00 en LIVERPOOL? Confírmala en la app." },
    { id: "card-expired", label: "Tarjeta temporal", title: "Tu tarjeta temporal expiró", message: "Tu tarjeta virtual temporal terminación 7342 expiró y ya no se puede usar." },
];
