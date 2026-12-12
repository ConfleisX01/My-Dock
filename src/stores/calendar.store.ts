import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import type { IcsEvent } from "@/lib/calendar/ics";

/** Evento creado en el propio dock */
export interface LocalEvent {
    id: string;
    title: string;
    start: number; // ms
    end: number;
    allDay: boolean;
}

/** Calendario suscrito por su dirección iCal (.ics) */
export interface CalendarFeed {
    id: string;
    name: string;
    url: string;
    color: string;
    enabled: boolean;
    syncedAt?: number;
    error?: string;
}

export const FEED_COLORS = ["#38bdf8", "#a78bfa", "#f472b6", "#fb923c", "#4ade80", "#facc15"];

interface CalendarState {
    events: LocalEvent[];
    feeds: CalendarFeed[];
    cache: Record<string, IcsEvent[]>; // eventos de cada calendario suscrito (para verlos sin conexión)
    alertLeadMin: number; // aviso antes de empezar; 0 = sin aviso
    notified: string[]; // ocurrencias ya avisadas (para no repetir)
    addEvent: (event: Omit<LocalEvent, "id">) => void;
    removeEvent: (id: string) => void;
    addFeed: (feed: Pick<CalendarFeed, "name" | "url" | "color">) => void;
    updateFeed: (id: string, patch: Partial<CalendarFeed>) => void;
    removeFeed: (id: string) => void;
    setCache: (id: string, events: IcsEvent[]) => void;
    setAlertLead: (minutes: number) => void;
    markNotified: (key: string) => void;
}

export const useCalendarStore = create<CalendarState>()(
    persist(
        (set) => ({
            events: [],
            feeds: [],
            cache: {},
            alertLeadMin: 10,
            notified: [],
            addEvent: (event) => set((s) => ({ events: [...s.events, { ...event, id: crypto.randomUUID() }] })),
            removeEvent: (id) => set((s) => ({ events: s.events.filter((e) => e.id !== id) })),
            addFeed: (feed) => set((s) => ({ feeds: [...s.feeds, { ...feed, id: crypto.randomUUID(), enabled: true }] })),
            updateFeed: (id, patch) => set((s) => ({ feeds: s.feeds.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
            removeFeed: (id) =>
                set((s) => {
                    const cache = { ...s.cache };
                    delete cache[id];
                    return { feeds: s.feeds.filter((f) => f.id !== id), cache };
                }),
            setCache: (id, events) => set((s) => ({ cache: { ...s.cache, [id]: events } })),
            setAlertLead: (alertLeadMin) => set({ alertLeadMin }),
            markNotified: (key) => set((s) => ({ notified: [key, ...s.notified.filter((k) => k !== key)].slice(0, 300) })),
        }),
        { name: "my-dock:calendar", storage: dockStorage }
    )
);
