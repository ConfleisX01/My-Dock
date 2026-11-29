// Relojes del mundo: nombres de ciudad en español, hora y diferencia respecto a la hora local.
import { fold } from "@/lib/text";

// Nombres en español de las zonas más buscadas (el resto: la ciudad del id IANA, "New_York" -> "New York")
const SPANISH_NAMES: Record<string, string> = {
    "America/Mexico_City": "Ciudad de México",
    "America/New_York": "Nueva York",
    "America/Los_Angeles": "Los Ángeles",
    "America/Chicago": "Chicago",
    "America/Bogota": "Bogotá",
    "America/Lima": "Lima",
    "America/Santiago": "Santiago de Chile",
    "America/Argentina/Buenos_Aires": "Buenos Aires",
    "America/Caracas": "Caracas",
    "America/Sao_Paulo": "São Paulo",
    "America/Havana": "La Habana",
    "America/Guatemala": "Guatemala",
    "America/Tijuana": "Tijuana",
    "America/Cancun": "Cancún",
    "America/Monterrey": "Monterrey",
    "America/Toronto": "Toronto",
    "Europe/Madrid": "Madrid",
    "Europe/London": "Londres",
    "Europe/Paris": "París",
    "Europe/Berlin": "Berlín",
    "Europe/Rome": "Roma",
    "Europe/Lisbon": "Lisboa",
    "Europe/Moscow": "Moscú",
    "Europe/Athens": "Atenas",
    "Asia/Tokyo": "Tokio",
    "Asia/Seoul": "Seúl",
    "Asia/Shanghai": "Pekín / Shanghái",
    "Asia/Hong_Kong": "Hong Kong",
    "Asia/Singapore": "Singapur",
    "Asia/Kolkata": "India (Nueva Delhi)",
    "Asia/Dubai": "Dubái",
    "Asia/Kathmandu": "Katmandú",
    "Australia/Sydney": "Sídney",
    "Pacific/Auckland": "Auckland",
    "Africa/Cairo": "El Cairo",
    "UTC": "UTC",
    // La lista del sistema (ICU) usa a veces los ids antiguos: mismos nombres para los dos
    "Asia/Katmandu": "Katmandú",
    "Asia/Calcutta": "India (Nueva Delhi)",
    "America/Buenos_Aires": "Buenos Aires",
    "Asia/Saigon": "Ciudad Ho Chi Minh",
    "Asia/Ho_Chi_Minh": "Ciudad Ho Chi Minh",
    "Europe/Kiev": "Kiev",
    "Europe/Kyiv": "Kiev",
};

export const SUGGESTED_ZONES = ["UTC", "Europe/Madrid", "America/New_York", "Asia/Tokyo"];

export function zoneLabel(zone: string) {
    return SPANISH_NAMES[zone] ?? zone.split("/").pop()!.replace(/_/g, " ");
}

/** Región del id ("America/Mexico_City" -> "America"), para distinguir ciudades con el mismo nombre */
export const zoneRegion = (zone: string) => (zone.includes("/") ? zone.split("/")[0] : "");

let allZones: string[] | null = null;
function zones() {
    if (!allZones) {
        try {
            allZones = (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf("timeZone");
        } catch {
            allZones = Object.keys(SPANISH_NAMES);
        }
        if (!allZones.includes("UTC")) allZones = ["UTC", ...allZones];
    }
    return allZones;
}

/** Zonas que coinciden con lo escrito (nombre en español, ciudad o id), las que empiezan así primero */
export function searchZones(query: string, limit = 8) {
    const q = fold(query.trim());
    if (!q) return [];
    const scored: { zone: string; score: number }[] = [];
    for (const zone of zones()) {
        const label = fold(zoneLabel(zone));
        const id = fold(zone.replace(/_/g, " "));
        const score = label.startsWith(q) ? 0 : label.includes(q) ? 1 : id.includes(q) ? 2 : -1;
        if (score >= 0) scored.push({ zone, score });
    }
    return scored.sort((a, b) => a.score - b.score || zoneLabel(a.zone).localeCompare(zoneLabel(b.zone), "es")).slice(0, limit).map((s) => s.zone);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsIn(zone: string, date: Date) {
    let f = formatters.get(zone);
    if (!f) {
        f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
        formatters.set(zone, f);
    }
    return Object.fromEntries(f.formatToParts(date).map((p) => [p.type, Number(p.value)])) as Record<string, number>;
}

/** Minutos que esa zona va por delante (+) o por detrás (-) de la hora local */
export function offsetFromLocal(zone: string, date = new Date()) {
    const p = partsIn(zone, date);
    const there = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const here = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes());
    return Math.round((there - here) / 60_000);
}

/** "+7 h", "−1 h 30 min", "+5 h 45 min", "misma hora" */
export function offsetLabel(minutes: number) {
    if (minutes === 0) return "misma hora";
    const sign = minutes > 0 ? "+" : "−";
    const abs = Math.abs(minutes);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return `${sign}${h ? `${h} h` : ""}${h && m ? " " : ""}${m ? `${m} min` : ""}`;
}

/** "mañana" / "ayer" si en esa zona ya es otro día; null si es el mismo */
export function dayShift(zone: string, date = new Date()) {
    const p = partsIn(zone, date);
    const there = Date.UTC(p.year, p.month - 1, p.day);
    const here = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const days = Math.round((there - here) / 86_400_000);
    return days > 0 ? "mañana" : days < 0 ? "ayer" : null;
}

/** De noche allí (de 20:00 a 6:59) */
export const isNight = (zone: string, date = new Date()) => {
    const h = partsIn(zone, date).hour;
    return h >= 20 || h < 7;
};

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
export function timeIn(zone: string, date = new Date()) {
    let f = timeFormatters.get(zone);
    if (!f) {
        f = new Intl.DateTimeFormat("es-MX", { timeZone: zone, hour: "numeric", minute: "2-digit" });
        timeFormatters.set(zone, f);
    }
    return f.format(date);
}

/** Cronómetro: "1:02.45" o "1:02:03.45" (horas solo si hacen falta) */
export function formatStopwatch(ms: number) {
    const total = Math.max(0, Math.floor(ms));
    const cs = String(Math.floor((total % 1000) / 10)).padStart(2, "0");
    const s = Math.floor(total / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}.${cs}` : `${m}:${sec}.${cs}`;
}
