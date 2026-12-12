// Lectura de calendarios iCalendar (.ics): Google Calendar, Outlook, iCloud... y expansión de los
// eventos que se repiten a fechas concretas. Solo lo necesario para mostrar una agenda.

export interface IcsEvent {
    uid: string;
    title: string;
    location?: string;
    start: number; // ms
    end: number; // ms (exclusivo)
    allDay: boolean;
    rrule?: RRule;
    exdates: number[]; // ocurrencias excluidas o sustituidas (por su inicio)
}

export interface RRule {
    freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
    interval: number;
    count?: number;
    until?: number;
    byDay?: number[]; // días de la semana (0 = domingo), solo para WEEKLY
}

export interface Occurrence {
    key: string; // único por ocurrencia: uid + inicio
    uid: string;
    title: string;
    location?: string;
    start: number;
    end: number;
    allDay: boolean;
}

const MAX_EVENTS = 3000;
const MAX_OCCURRENCES = 2000;

// Outlook/Exchange usan nombres de zona de Windows; Intl solo entiende los de IANA
const WINDOWS_ZONES: Record<string, string> = {
    "Central Standard Time (Mexico)": "America/Mexico_City",
    "Pacific Standard Time (Mexico)": "America/Tijuana",
    "Mountain Standard Time (Mexico)": "America/Mazatlan",
    "Pacific Standard Time": "America/Los_Angeles",
    "Mountain Standard Time": "America/Denver",
    "Central Standard Time": "America/Chicago",
    "Eastern Standard Time": "America/New_York",
    "SA Pacific Standard Time": "America/Bogota",
    "Argentina Standard Time": "America/Buenos_Aires",
    "Pacific SA Standard Time": "America/Santiago",
    "Romance Standard Time": "Europe/Paris",
    "W. Europe Standard Time": "Europe/Berlin",
    "GMT Standard Time": "Europe/London",
    UTC: "UTC",
};

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

const zoneFormatters = new Map<string, Intl.DateTimeFormat | null>();

function zoneFormatter(zone: string) {
    if (!zoneFormatters.has(zone)) {
        try {
            zoneFormatters.set(zone, new Intl.DateTimeFormat("en-US", {
                timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
                hour: "numeric", minute: "numeric", second: "numeric",
            }));
        } catch {
            zoneFormatters.set(zone, null); // zona desconocida: se tratará como hora local
        }
    }
    return zoneFormatters.get(zone)!;
}

// Diferencia (ms) entre la hora de la zona y UTC en ese instante
function zoneOffset(utc: number, formatter: Intl.DateTimeFormat) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(utc)).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - utc;
}

/** Hora de reloj en una zona horaria -> instante (ms). Zona desconocida o ausente: hora local. */
function zonedTime(y: number, mo: number, d: number, h: number, mi: number, s: number, zone?: string) {
    const formatter = zone ? zoneFormatter(WINDOWS_ZONES[zone] ?? zone) : null;
    if (!formatter) return new Date(y, mo, d, h, mi, s).getTime();
    const guess = Date.UTC(y, mo, d, h, mi, s);
    // Dos pasadas: la primera estimación puede caer al otro lado de un cambio de horario
    const first = guess - zoneOffset(guess, formatter);
    return guess - zoneOffset(first, formatter);
}

interface Prop {
    name: string;
    params: Record<string, string>;
    value: string;
}

function parseDate(prop: Prop): { ms: number; allDay: boolean } | null {
    const v = prop.value.trim();
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
    if (date || prop.params.VALUE === "DATE") {
        const m = date ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
        if (!m) return null;
        return { ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime(), allDay: true }; // día local, sin hora
    }
    const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
    if (!dt) return null;
    const [y, mo, d, h, mi, s] = dt.slice(1, 7).map(Number);
    if (dt[7] === "Z") return { ms: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
    return { ms: zonedTime(y, mo - 1, d, h, mi, s, prop.params.TZID), allDay: false };
}

// P1D, PT1H30M, -PT15M...
function parseDuration(value: string) {
    const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
    if (!m) return null;
    const [, sign, w, d, h, mi, s] = m;
    const ms = (((+w || 0) * 7 + (+d || 0)) * 86_400 + (+h || 0) * 3600 + (+mi || 0) * 60 + (+s || 0)) * 1000;
    return sign === "-" ? -ms : ms;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function parseRRule(value: string): RRule | undefined {
    const parts = Object.fromEntries(value.split(";").map((p) => p.split("=") as [string, string]));
    const freq = parts.FREQ as RRule["freq"];
    if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return undefined; // HOURLY y demás: se ignora
    let until: number | undefined;
    if (parts.UNTIL) until = parseDate({ name: "UNTIL", params: {}, value: parts.UNTIL })?.ms;
    const byDay = parts.BYDAY?.split(",")
        .map((d) => DAYS.indexOf(d.slice(-2)))
        .filter((d) => d >= 0);
    return {
        freq,
        interval: Math.max(1, Number(parts.INTERVAL) || 1),
        count: parts.COUNT ? Number(parts.COUNT) : undefined,
        until,
        byDay: freq === "WEEKLY" && byDay?.length ? byDay : undefined,
    };
}

// iCalendar: el texto escapa ",", ";" y saltos de línea
const unescape = (text: string) => text.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------

function parseLine(line: string): Prop | null {
    // NOMBRE;PARAM=valor;PARAM="valor:con:dos puntos":VALOR
    let i = 0;
    let quoted = false;
    for (; i < line.length; i++) {
        if (line[i] === '"') quoted = !quoted;
        else if (line[i] === ":" && !quoted) break;
    }
    if (i >= line.length) return null;
    const [name, ...rawParams] = line.slice(0, i).split(";");
    const params: Record<string, string> = {};
    for (const p of rawParams) {
        const eq = p.indexOf("=");
        if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
    }
    return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

/** Eventos de un calendario .ics (las repeticiones sin expandir: ver expandEvents) */
export function parseIcs(text: string): IcsEvent[] {
    // Las líneas largas continúan en la siguiente empezando por espacio o tabulador
    const lines = text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
    const events: IcsEvent[] = [];
    const overrides: { uid: string; recurrenceId: number }[] = [];
    let current: Prop[] | null = null;
    let depth = 0; // VALARM y demás dentro del VEVENT

    for (const line of lines) {
        if (line === "BEGIN:VEVENT") {
            current = [];
            depth = 0;
            continue;
        }
        if (!current) continue;
        if (line.startsWith("BEGIN:")) depth++;
        else if (line.startsWith("END:") && line !== "END:VEVENT") depth--;
        else if (line === "END:VEVENT") {
            const event = buildEvent(current, overrides);
            if (event) events.push(event);
            current = null;
            if (events.length >= MAX_EVENTS) break;
        } else if (depth === 0) {
            const prop = parseLine(line);
            if (prop) current.push(prop);
        }
    }

    // Una ocurrencia modificada sustituye a la que generaría la regla
    for (const o of overrides) {
        const master = events.find((e) => e.uid === o.uid && e.rrule);
        if (master) master.exdates.push(o.recurrenceId);
    }
    return events;
}

function buildEvent(props: Prop[], overrides: { uid: string; recurrenceId: number }[]): IcsEvent | null {
    const get = (name: string) => props.find((p) => p.name === name);
    const status = get("STATUS")?.value.trim().toUpperCase();
    if (status === "CANCELLED") return null;

    const start = get("DTSTART") && parseDate(get("DTSTART")!);
    if (!start) return null;
    const endProp = get("DTEND");
    const duration = get("DURATION") && parseDuration(get("DURATION")!.value);
    const end = endProp ? parseDate(endProp)?.ms : duration != null ? start.ms + duration : start.allDay ? start.ms + 86_400_000 : start.ms;

    const uid = get("UID")?.value.trim() || `${start.ms}-${Math.random().toString(36).slice(2)}`;
    const recurrence = get("RECURRENCE-ID") && parseDate(get("RECURRENCE-ID")!);
    if (recurrence) overrides.push({ uid, recurrenceId: recurrence.ms });

    const exdates = props
        .filter((p) => p.name === "EXDATE")
        .flatMap((p) => p.value.split(",").map((value) => parseDate({ ...p, value })?.ms))
        .filter((ms): ms is number => ms != null);

    const location = get("LOCATION") && unescape(get("LOCATION")!.value);
    return {
        uid,
        title: unescape(get("SUMMARY")?.value ?? "") || "(Sin título)",
        location: location || undefined,
        start: start.ms,
        end: Math.max(end ?? start.ms, start.ms),
        allDay: start.allDay,
        rrule: recurrence ? undefined : get("RRULE") ? parseRRule(get("RRULE")!.value) : undefined,
        exdates,
    };
}

// ---------------------------------------------------------------------------
// Repeticiones
// ---------------------------------------------------------------------------

// Paso de la regla en fecha local (respeta los cambios de horario: una reunión a las 10 sigue a las 10)
function step(date: Date, freq: RRule["freq"], n: number) {
    const d = new Date(date);
    if (freq === "DAILY") d.setDate(d.getDate() + n);
    else if (freq === "WEEKLY") d.setDate(d.getDate() + 7 * n);
    else if (freq === "MONTHLY") d.setMonth(d.getMonth() + n);
    else d.setFullYear(d.getFullYear() + n);
    return d;
}

/** Ocurrencias de los eventos que tocan el intervalo [from, to), ordenadas por inicio */
export function expandEvents(events: IcsEvent[], from: number, to: number): Occurrence[] {
    const out: Occurrence[] = [];
    const push = (e: IcsEvent, start: number) => {
        const end = start + (e.end - e.start);
        if (end <= from || start >= to || e.exdates.includes(start)) return;
        out.push({ key: `${e.uid}@${start}`, uid: e.uid, title: e.title, location: e.location, start, end, allDay: e.allDay });
    };

    for (const e of events) {
        if (!e.rrule) {
            push(e, e.start);
            continue;
        }
        const { freq, interval, count, until, byDay } = e.rrule;
        const first = new Date(e.start);
        let emitted = 0;

        for (let i = 0; i < 5000 && out.length < MAX_OCCURRENCES; i++) {
            const base = step(first, freq, i * interval);
            // Semanal con días concretos: cada día marcado de esa semana (desde el lunes... o el de inicio)
            const starts = byDay
                ? byDay
                      .map((day) => {
                          const d = new Date(base);
                          d.setDate(d.getDate() + ((day - base.getDay() + 7) % 7));
                          return d.getTime();
                      })
                      .filter((t) => t >= e.start)
                      .sort((a, b) => a - b)
                : [base.getTime()];

            let stop = false;
            for (const start of starts) {
                if ((until !== undefined && start > until) || (count !== undefined && emitted >= count)) {
                    stop = true;
                    break;
                }
                emitted++;
                push(e, start);
            }
            if (stop || base.getTime() >= to) break;
        }
    }
    return out.sort((a, b) => a.start - b.start);
}
