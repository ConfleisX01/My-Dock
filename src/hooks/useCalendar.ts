import { useEffect } from "react";
import { agenda, formatTime } from "@/lib/calendar/agenda";
import { parseIcs } from "@/lib/calendar/ics";
import { useCalendarStore } from "@/stores/calendar.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useThemeStore } from "@/stores/theme.store";

const SYNC_EVERY_MS = 30 * 60_000;
const MAX_WAIT_MS = 60_000; // tras suspender el equipo, los temporizadores largos llegan tarde
export const CALENDAR_SOURCE = "Calendario";

/** Descarga los calendarios suscritos y guarda sus eventos (también sirven sin conexión). */
export async function syncFeeds(onlyId?: string) {
    const { feeds, setCache, updateFeed } = useCalendarStore.getState();
    for (const feed of feeds) {
        if (!feed.enabled || (onlyId && feed.id !== onlyId)) continue;
        const result = await window.dockApi?.fetchCalendar?.(feed.url);
        if (!result) return;
        if (result.ok) {
            setCache(feed.id, parseIcs(result.text));
            updateFeed(feed.id, { syncedAt: Date.now(), error: undefined });
        } else {
            updateFeed(feed.id, { error: result.message }); // se queda con lo último descargado
        }
    }
}

/** Sincroniza los calendarios y avisa en la isla antes de cada evento con hora. */
export function useCalendar() {
    const feedKey = useCalendarStore((s) => s.feeds.map((f) => `${f.id}:${f.url}:${f.enabled}`).join("|"));
    const events = useCalendarStore((s) => s.events);
    const cache = useCalendarStore((s) => s.cache);
    const lead = useCalendarStore((s) => s.alertLeadMin);

    useEffect(() => {
        void syncFeeds();
        const timer = setInterval(() => void syncFeeds(), SYNC_EVERY_MS);
        return () => clearInterval(timer);
    }, [feedKey]);

    // Avisos: el próximo evento con hora cuyo "lead" antes ya llegó
    useEffect(() => {
        if (lead <= 0) return;
        let timer: ReturnType<typeof setTimeout>;
        const leadMs = lead * 60_000;

        const check = () => {
            const now = Date.now();
            const accent = useThemeStore.getState().pill.accent;
            const upcoming = agenda(now, now + 24 * 3_600_000 + leadMs, accent).filter((i) => !i.allDay && i.start > now);
            const { notified, markNotified } = useCalendarStore.getState();

            for (const item of upcoming) {
                if (item.start - leadMs > now || notified.includes(item.key)) continue;
                markNotified(item.key);
                const minutes = Math.max(1, Math.round((item.start - now) / 60_000));
                useNotificationStore.getState().addNotification({
                    id: `event-${item.key}`,
                    variant: "info",
                    title: item.title,
                    source: CALENDAR_SOURCE,
                    message: `En ${minutes} min · ${formatTime(item.start)}${item.location ? ` · ${item.location}` : ""}`,
                    receivedAt: now,
                    origin: "local",
                });
            }

            const next = Math.min(...upcoming.filter((i) => !notified.includes(i.key)).map((i) => i.start - leadMs));
            timer = setTimeout(check, Number.isFinite(next) ? Math.min(Math.max(next - Date.now(), 1000), MAX_WAIT_MS) : MAX_WAIT_MS);
        };

        check();
        return () => clearTimeout(timer);
    }, [events, cache, lead]);
}
