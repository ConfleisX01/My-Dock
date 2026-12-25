import { isoDate, parseDate } from "@/lib/subscriptions";

// Lo que comparten los lectores de los correos que manda el Apps Script (scripts/apps-script/correo.gs):
// las suscripciones (subscription-email.ts) y los paquetes (package-email.ts). Fechas en español e
// inglés y «lo primero que va después de tal palabra».

export interface Found<T> {
    value: T;
    index: number;
}

/** Sin acentos, en minúsculas y con un solo espacio: así se buscan las frases */
export const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ");

/** El primero que va después de alguna de estas palabras (a menos de `within` caracteres) */
export function after<T>(text: string, found: Found<T>[], words: RegExp, within = 60): T | null {
    for (const w of text.matchAll(new RegExp(words.source, "g"))) {
        const end = w.index + w[0].length;
        const hit = found.find((f) => f.index >= end && f.index - end <= within);
        if (hit) return hit.value;
    }
    return null;
}

// --- Fechas ----------------------------------------------------------------------------------------

export const MONTHS: Record<string, number> = {
    enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
    ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
    jan: 1, apr: 4, aug: 8, dec: 12,
};
export const MONTH = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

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

/** Las fechas con mes del texto (ya en `plain`), en su orden. Sin año: la más cercana a `receivedOn` */
export function dates(text: string, receivedOn: string): Found<string>[] {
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
