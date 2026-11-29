// Recordatorios: entender cuándo a partir de lo escrito ("llamar a Ana mañana a las 10") y
// mostrar fechas cortas ("hoy 17:30", "mañana 9:00", "vie 9:00").

const MIN = 60_000;
const DEFAULT_HOUR = 9; // "mañana" o "el lunes" sin hora: a las 9:00

export const REMINDER_SOURCE = "Recordatorios";

const WEEKDAYS: [RegExp, number][] = [
    [/domingo/i, 0],
    [/lunes/i, 1],
    [/martes/i, 2],
    [/mi[ée]rcoles/i, 3],
    [/jueves/i, 4],
    [/viernes/i, 5],
    [/s[áa]bado/i, 6],
];

export interface ParsedReminder {
    text: string; // lo escrito sin la parte de la fecha
    at: number | null; // null = no se entendió ninguna fecha
}

function amountToMinutes(amount: string, unit: string) {
    const n = /^media$/i.test(amount) ? 0.5 : /^una?$/i.test(amount) ? 1 : Number(amount);
    return /^h/i.test(unit) ? n * 60 : n;
}

/** Extrae la fecha de un recordatorio escrito en español. */
export function parseReminder(input: string, now = new Date()): ParsedReminder {
    let text = ` ${input} `;
    const take = (re: RegExp) => {
        const match = re.exec(text);
        if (match) text = text.slice(0, match.index) + " " + text.slice(match.index + match[0].length);
        return match;
    };

    // "en 20 min", "en una hora", "en media hora": relativo, no admite nada más
    const relative = take(/\sen\s+(\d+(?:[.,]\d+)?|una?|media)\s*(minutos?|mins?|m|horas?|hrs?|h)(?=[\s,.;!?]|$)/i);
    if (relative) {
        const minutes = amountToMinutes(relative[1].replace(",", "."), relative[2]);
        return { text: clean(text), at: now.getTime() + minutes * MIN };
    }

    // Día: "pasado mañana", "mañana", "hoy", "el viernes"
    let dayOffset: number | null = null;
    if (take(/\spasado\s+ma[ñn]ana(?=[\s,.;!?]|$)/i)) dayOffset = 2;
    else if (take(/\sma[ñn]ana(?=[\s,.;!?]|$)/i)) dayOffset = 1;
    else if (take(/\shoy(?=[\s,.;!?]|$)/i)) dayOffset = 0;
    else {
        for (const [re, weekday] of WEEKDAYS) {
            if (take(new RegExp(`\\s(?:el\\s+)?${re.source}(?=[\\s,.;!?]|$)`, "i"))) {
                // El próximo (si hoy es ese día, el de la semana que viene)
                dayOffset = ((weekday - now.getDay() + 7) % 7) || 7;
                break;
            }
        }
    }

    // Hora: "a las 10", "a la 1:30 pm", "@17:30", "17:30"
    let hour: number | null = null;
    let minute = 0;
    let meridiem: string | undefined;
    const time =
        take(/\s(?:a\s+las?|@)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?(?=[\s,.;!?]|$)/i) ??
        take(/\s(\d{1,2})[:.](\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)?(?=[\s,.;!?]|$)/i);
    if (time) {
        hour = Number(time[1]);
        minute = Number(time[2] ?? 0);
        meridiem = time[3]?.replace(/[\s.]/g, "").toLowerCase();
        if (meridiem === "pm" && hour < 12) hour += 12;
        if (meridiem === "am" && hour === 12) hour = 0;
        if (hour > 23 || minute > 59) return { text: input.trim(), at: null };
    }

    if (dayOffset === null && hour === null) return { text: input.trim(), at: null };

    const date = new Date(now);
    date.setSeconds(0, 0);
    date.setDate(date.getDate() + (dayOffset ?? 0));
    date.setHours(hour ?? DEFAULT_HOUR, hour === null ? 0 : minute);

    // Solo la hora y ya pasó hoy: "a las 5" a las 14:00 son las 17:00; si no, mañana
    if (dayOffset === null && date.getTime() <= now.getTime()) {
        if (!meridiem && hour !== null && hour < 12) date.setHours(hour + 12);
        if (date.getTime() <= now.getTime()) date.setDate(date.getDate() + 1);
    }

    return { text: clean(text), at: date.getTime() };
}

// Quita restos de la fecha ("llamar a Ana , " -> "Llamar a Ana") y pone mayúscula inicial
function clean(text: string) {
    const trimmed = text.replace(/\s+/g, " ").replace(/\s+([,.;!?])/g, "$1").replace(/^[\s,.;]+|[\s,;]+$/g, "").trim();
    return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : "";
}

const time = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat("es-MX", { weekday: "short" });
const day = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "hoy 5:30 p.m." · "mañana 9:00 a.m." · "vie 9:00 a.m." · "3 dic 9:00 a.m." */
export function formatWhen(at: number, now = new Date()) {
    const date = new Date(at);
    const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
    const t = time.format(date);
    if (days === 0) return `hoy ${t}`;
    if (days === 1) return `mañana ${t}`;
    if (days === -1) return `ayer ${t}`;
    if (days > 1 && days < 7) return `${weekday.format(date).replace(".", "")} ${t}`;
    return `${day.format(date).replace(".", "")} ${t}`;
}
