import { expandEvents, type IcsEvent } from "@/lib/calendar/ics";
import { useCalendarStore } from "@/stores/calendar.store";

/** Una ocurrencia lista para mostrar, venga de un calendario suscrito o del propio dock */
export interface AgendaItem {
    key: string;
    title: string;
    location?: string;
    start: number;
    end: number;
    allDay: boolean;
    color: string;
    source: string; // nombre del calendario ("Dock" para los propios)
    localId?: string; // eventos propios: se pueden borrar
}

const DAY = 86_400_000;

/** Lo que hay entre `from` y `to` en todos los calendarios activos, ordenado */
export function agenda(from: number, to: number, accent: string): AgendaItem[] {
    const { events, feeds, cache } = useCalendarStore.getState();
    const items: AgendaItem[] = [];

    for (const feed of feeds) {
        if (!feed.enabled) continue;
        for (const o of expandEvents(cache[feed.id] ?? [], from, to)) {
            items.push({ ...o, color: feed.color, source: feed.name });
        }
    }

    const local: IcsEvent[] = events.map((e) => ({ uid: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay, exdates: [] }));
    for (const o of expandEvents(local, from, to)) {
        items.push({ ...o, color: accent, source: "Dock", localId: o.uid });
    }

    // Todo el día primero; después por hora
    return items.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

export const dayRange = (date: Date) => {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    return [start, start + DAY] as const;
};

const time = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
export const formatTime = (ms: number) => time.format(new Date(ms));

/** "Todo el día" · "10:00 a.m. – 11:30 a.m." */
export const formatSpan = (item: Pick<AgendaItem, "start" | "end" | "allDay">) =>
    item.allDay ? "Todo el día" : item.end > item.start ? `${formatTime(item.start)} – ${formatTime(item.end)}` : formatTime(item.start);
