import { useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bell, MapPin, Music2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { getLocalTimeZone, today, type DateValue } from "@internationalized/date";
import { DateCalendar } from "@/components/DateCalendar";
import { TrackProgress } from "@/components/media/TrackProgress";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { useAccent } from "@/components/notification/accent";
import { TimeAgo } from "@/components/TimeAgo";
import { agenda, dayRange, formatSpan, type AgendaItem } from "@/lib/calendar/agenda";
import { canOpenNotification, openNotificationApp } from "@/lib/notifications";
import { useCalendarStore } from "@/stores/calendar.store";
import { useMediaStore } from "@/stores/media.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useThemeStore } from "@/stores/theme.store";
import type { DockNotification } from "@/types/notification";
import { PanelTitle } from "./Panel";

const DAY = 86_400_000;
const MAX_NOTIFICATIONS = 6;

const weekdayLong = new Intl.DateTimeFormat("es-MX", { weekday: "long" });
const dateLong = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric" });
const dayTitle = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" });

const toDate = (d: DateValue) => d.toDate(getLocalTimeZone());
const dayKey = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

const media = (command: Parameters<NonNullable<Window["dockApi"]>["mediaCommand"]>[0]) => window.dockApi?.mediaCommand(command);

/**
 * Lo que abre el reloj, como el de GNOME: a la izquierda lo que suena y los avisos del dock; a la
 * derecha la fecha, el calendario y lo que hay ese día
 */
export function ClockPanel({ now, onClose }: { now: Date; onClose: () => void }) {
    return (
        <div className="flex gap-3 p-3">
            <div className="flex w-[330px] min-w-0 flex-col gap-3">
                <MediaCard />
                <Notifications onClose={onClose} />
            </div>
            <div className="w-px shrink-0 self-stretch bg-pill-fg/10" />
            <CalendarColumn now={now} />
        </div>
    );
}

function MediaCard() {
    const track = useMediaStore((s) => s.track);
    const playing = useMediaStore((s) => s.isPlaying);
    return (
        <AnimatePresence initial={false}>
            {track && (
                <motion.div
                    key="media"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                >
                    <div className="flex flex-col gap-2 rounded-2xl bg-pill-fg/6 p-2.5">
                        <div className="flex items-center gap-2.5">
                            {track.coverUrl ? (
                                <img src={track.coverUrl} alt="" draggable={false} className="size-12 shrink-0 rounded-xl object-cover" />
                            ) : (
                                <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pill-fg/10">
                                    <Music2 className="size-5 text-pill-fg/60" />
                                </span>
                            )}
                            <div className="min-w-0 flex-1 leading-tight">
                                <p className="truncate text-[13px] font-semibold">{track.title || "Sin título"}</p>
                                <p className="truncate text-[12px] text-pill-fg/60">{track.artist || track.app || ""}</p>
                            </div>
                            <div className="flex shrink-0 items-center">
                                <MediaButton label="Anterior" disabled={track.canPrevious === false} onPress={() => media("previous")}>
                                    <SkipBack className="size-4" fill="currentColor" />
                                </MediaButton>
                                <MediaButton label={playing ? "Pausar" : "Reproducir"} onPress={() => media("toggle")} big>
                                    {playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
                                </MediaButton>
                                <MediaButton label="Siguiente" disabled={track.canNext === false} onPress={() => media("next")}>
                                    <SkipForward className="size-4" fill="currentColor" />
                                </MediaButton>
                            </div>
                        </div>
                        <TrackProgress onSeek={(ms) => media(`seek ${ms}`)} />
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}

function MediaButton({ label, onPress, disabled = false, big = false, children }: { label: string; onPress: () => void; disabled?: boolean; big?: boolean; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onPress}
            className={`flex items-center justify-center rounded-full transition-colors disabled:opacity-30 ${big ? "size-9 bg-pill-fg/12 hover:bg-pill-fg/20" : "size-8 hover:bg-pill-fg/10"}`}
        >
            {children}
        </button>
    );
}

function Notifications({ onClose }: { onClose: () => void }) {
    const all = useNotificationStore((s) => s.notifications);
    const list = useMemo(() => [...all].sort((a, b) => b.receivedAt - a.receivedAt).slice(0, MAX_NOTIFICATIONS), [all]);
    const request = window.dockApi?.topbar?.request;
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <PanelTitle
                end={
                    all.length > 0 && request ? (
                        <button type="button" onClick={() => request({ type: "notifications-clear" })} className="rounded-full px-2 py-0.5 text-[11px] font-medium text-pill-fg/60 transition-colors hover:bg-pill-fg/10 hover:text-pill-fg">
                            Limpiar
                        </button>
                    ) : undefined
                }
            >
                Avisos{all.length > MAX_NOTIFICATIONS ? ` · ${all.length}` : ""}
            </PanelTitle>
            {list.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-pill-fg/40">
                    <Bell className="size-7" strokeWidth={1.6} />
                    <p className="text-[12px]">Sin avisos</p>
                </div>
            ) : (
                <ul className="flex flex-col gap-1.5 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
                    <AnimatePresence initial={false}>
                        {list.map((n) => (
                            <NotificationRow key={n.id} notification={n} onClose={onClose} />
                        ))}
                    </AnimatePresence>
                </ul>
            )}
        </div>
    );
}

function NotificationRow({ notification, onClose }: { notification: DockNotification; onClose: () => void }) {
    const accent = useAccent(notification);
    const canOpen = canOpenNotification(notification);
    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
            className="group relative flex items-center gap-2.5 rounded-xl bg-pill-fg/6 px-2.5 py-2"
        >
            <button
                type="button"
                disabled={!canOpen}
                onClick={() => {
                    onClose();
                    openNotificationApp(notification);
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
                <AppAvatar source={notification.source} accent={accent} size={30} />
                <span className="min-w-0 flex-1 leading-tight">
                    <span className="flex items-baseline gap-1.5">
                        <span className="truncate text-[12px] font-semibold">{notification.title}</span>
                        <span className="ml-auto shrink-0 text-[10px] text-pill-fg/45">
                            <TimeAgo at={notification.receivedAt} />
                        </span>
                    </span>
                    <span className="block truncate text-[12px] text-pill-fg/60">{notification.message || notification.source}</span>
                </span>
            </button>
            <button
                type="button"
                aria-label="Descartar"
                onClick={() => window.dockApi?.topbar?.request({ type: "notification-dismiss", id: notification.id })}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-pill-fg/45 opacity-0 transition hover:bg-pill-fg/10 hover:text-pill-fg group-hover:opacity-100"
            >
                <X className="size-3.5" />
            </button>
        </motion.li>
    );
}

/** Se vuelve a calcular cuando cambian los eventos, los calendarios o el acento */
function useAgendaVersion() {
    const events = useCalendarStore((s) => s.events);
    const cache = useCalendarStore((s) => s.cache);
    const feeds = useCalendarStore((s) => s.feeds);
    const accent = useThemeStore((s) => s.pill.accent);
    return { events, cache, feeds, accent };
}

function CalendarColumn({ now }: { now: Date }) {
    const [date, setDate] = useState<DateValue>(() => today(getLocalTimeZone()));
    const [focused, setFocused] = useState<DateValue>(date);
    const version = useAgendaVersion();

    const marked = useMemo(() => {
        void version;
        const first = new Date(focused.year, focused.month - 1, 1).getTime();
        const days = new Set<string>();
        for (const item of agenda(first - 7 * DAY, first + 45 * DAY, version.accent)) {
            for (let t = item.start; t < Math.max(item.end, item.start + 1); t += DAY) days.add(dayKey(t));
        }
        return days;
    }, [focused, version]);

    const [from, to] = dayRange(toDate(date));
    const items = useMemo(() => {
        void version;
        return agenda(from, to, version.accent);
    }, [from, to, version]);
    const isToday = date.compare(today(getLocalTimeZone())) === 0;

    return (
        <div className="flex w-[292px] shrink-0 flex-col gap-2">
            {/* Hoy, en grande (como GNOME): pulsarlo vuelve a hoy */}
            <button
                type="button"
                onClick={() => {
                    const t = today(getLocalTimeZone());
                    setDate(t);
                    setFocused(t);
                }}
                className="rounded-xl px-1.5 py-1 text-left transition-colors hover:bg-pill-fg/8"
            >
                <p className="text-[12px] font-medium text-pill-fg/60 first-letter:uppercase">{weekdayLong.format(now)}</p>
                <p className="text-[17px] font-semibold leading-tight">{dateLong.format(now)}</p>
            </button>
            <DateCalendar
                aria-label="Calendario"
                value={date as never}
                onChange={(d) => setDate(d)}
                focusedValue={focused as never}
                onFocusChange={setFocused}
                marked={(d) => marked.has(`${d.year}-${d.month - 1}-${d.day}`)}
                firstDayOfWeek="mon"
                className="bg-transparent p-0 text-sm"
            />
            <div className="flex flex-col gap-1.5 border-t border-pill-fg/10 pt-2">
                <p className="px-1 text-[12px] font-semibold first-letter:uppercase">{isToday ? "Hoy" : dayTitle.format(toDate(date))}</p>
                {items.length === 0 ? (
                    <p className="px-1 text-[12px] text-pill-fg/45">Sin eventos</p>
                ) : (
                    <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
                        {items.map((item) => (
                            <EventRow key={item.key} item={item} />
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}

function EventRow({ item }: { item: AgendaItem }) {
    return (
        <li className="relative flex items-start gap-2.5 overflow-hidden rounded-xl bg-pill-fg/6 py-1.5 pl-3 pr-2">
            <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full" style={{ background: item.color }} />
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[12px] font-medium">{item.title}</p>
                <p className="flex items-center gap-1 truncate text-[11px] tabular-nums text-pill-fg/55">
                    {formatSpan(item)}
                    {item.location && (
                        <>
                            <MapPin className="ml-1 size-2.5 shrink-0" />
                            <span className="truncate">{item.location}</span>
                        </>
                    )}
                </p>
            </div>
        </li>
    );
}
