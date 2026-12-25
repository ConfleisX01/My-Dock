import { CalendarIcon, MapPin, Plus, Trash2, X } from "lucide-react";
import { CalendarPeek } from "./peeks";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarDate, getLocalTimeZone, today, type DateValue } from "@internationalized/date";
import { Button } from "@heroui/react";
import { DateCalendar } from "@/components/DateCalendar";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import { agenda, dayRange, formatSpan, formatTime, type AgendaItem } from "@/lib/calendar/agenda";
import { useCalendarStore } from "@/stores/calendar.store";
import { useCalendarViewStore } from "@/stores/calendar-view.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useThemeStore } from "@/stores/theme.store";
import { useWidgetsStore } from "@/stores/widgets.store";

const DAY = 86_400_000;
const SOON_MS = 60 * 60_000; // un evento en menos de una hora se anuncia en la píldora contraída

const shortDate = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" });

const toDate = (d: DateValue) => d.toDate(getLocalTimeZone());
const fromMs = (ms: number) => {
    const d = new Date(ms);
    return new CalendarDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
const dayKey = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

// Se vuelve a calcular cuando cambian eventos, calendarios o el acento
function useAgendaVersion() {
    const events = useCalendarStore((s) => s.events);
    const cache = useCalendarStore((s) => s.cache);
    const feeds = useCalendarStore((s) => s.feeds);
    const accent = useThemeStore((s) => s.pill.accent);
    return { events, cache, feeds, accent };
}

export function CalendarWidget() {
    const now = useNow("minute");
    const version = useAgendaVersion();

    // Próximo evento con hora en menos de una hora: la píldora contraída lo anuncia
    const soon = useMemo(() => {
        void version; // depende del contenido de los calendarios
        const t = now.getTime();
        return agenda(t, t + SOON_MS, version.accent).find((i) => !i.allDay && i.start > t);
    }, [now, version]);

    return (
        <PillContainer
            id="calendar"
            settingsSection="calendar"
            peek={<CalendarPeek />}
            label={`Calendario, ${shortDate.format(now)}${soon ? `. Próximo: ${soon.title} a las ${formatTime(soon.start)}` : ""}`}
            compact={<CalendarIcon className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    <CalendarIcon className="w-5" />
                    {soon ? (
                        <small className="flex min-w-0 max-w-40 items-center gap-1.5 tabular-nums">
                            <span className="size-1.5 shrink-0 rounded-full" style={{ background: soon.color }} />
                            <span className="truncate">{soon.title}</span>
                            <span className="shrink-0 text-pill-fg/55">{formatTime(soon.start)}</span>
                        </small>
                    ) : (
                        <small className="inline-block tabular-nums first-letter:uppercase">{shortDate.format(now)}</small>
                    )}
                </div>
            }
            expanded={<CalendarPanel />}
        />
    );
}

function CalendarPanel() {
    const requested = useCalendarViewStore((s) => s.day);
    const adding = useCalendarViewStore((s) => s.adding);
    const setAdding = useCalendarViewStore((s) => s.setAdding);
    const [date, setDate] = useState<DateValue>(() => (requested ? fromMs(requested) : today(getLocalTimeZone())));
    const [focused, setFocused] = useState<DateValue>(date);
    const version = useAgendaVersion();
    const hasFeeds = version.feeds.length > 0;

    // El día pedido (p. ej. desde la paleta) solo vale para esta vez: al cerrar, vuelve a hoy
    useEffect(() => () => useCalendarViewStore.getState().show(null), []);

    // Días con eventos del mes que se ve (con margen: la rejilla enseña días de los meses vecinos)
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
        // Evita que los clics dentro del calendario cierren la píldora
        <div className="flex w-72 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <DateCalendar
                aria-label="Calendario"
                value={date as never}
                onChange={(d) => {
                    setDate(d);
                    setAdding(false);
                }}
                focusedValue={focused as never}
                onFocusChange={setFocused}
                marked={(d) => marked.has(`${d.year}-${d.month - 1}-${d.day}`)}
                firstDayOfWeek="mon"
                className="bg-transparent p-0 text-sm"
            />

            <div className="flex flex-col gap-2 border-t border-pill-fg/10 pt-3">
                <div className="flex items-center justify-between px-0.5">
                    <p className="text-xs font-semibold first-letter:uppercase">{isToday ? "Hoy" : longDate.format(toDate(date))}</p>
                    <Button
                        isIconOnly
                        variant="ghost"
                        size="sm"
                        aria-label={adding ? "Cancelar" : "Añadir evento este día"}
                        onPress={() => setAdding(!adding)}
                        className="size-6 min-w-0 rounded-full text-pill-fg/55 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        {adding ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
                    </Button>
                </div>

                {adding && <NewEventForm day={toDate(date)} onDone={() => setAdding(false)} />}

                {items.length === 0 ? (
                    !adding && (
                        <p className="px-0.5 text-[11px] text-pill-fg/40">
                            Sin eventos{!hasFeeds && " · conecta tu calendario en Configuración"}
                        </p>
                    )
                ) : (
                    <ul className="flex max-h-44 flex-col gap-1 overflow-y-auto pr-1 [scrollbar-width:thin]">
                        {items.map((item) => (
                            <EventRow key={item.key} item={item} />
                        ))}
                    </ul>
                )}

                {!hasFeeds && items.length === 0 && !adding && (
                    <button
                        type="button"
                        onClick={() => {
                            useWidgetsStore.getState().close();
                            useScreenPanelStore.getState().open("calendar");
                        }}
                        className="self-start px-0.5 text-[11px] text-pill-accent hover:underline"
                    >
                        Conectar Google Calendar u Outlook
                    </button>
                )}
            </div>
        </div>
    );
}

function EventRow({ item }: { item: AgendaItem }) {
    const removeEvent = useCalendarStore((s) => s.removeEvent);
    return (
        <li className="group relative flex items-start gap-2.5 overflow-hidden rounded-xl bg-pill-fg/5 py-2 pl-3 pr-2">
            <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full" style={{ background: item.color }} />
            <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-xs font-medium">{item.title}</p>
                <p className="flex items-center gap-1 truncate text-[10px] tabular-nums text-pill-fg/50">
                    {formatSpan(item)}
                    {item.location && (
                        <>
                            <MapPin className="ml-1 size-2.5 shrink-0" />
                            <span className="truncate">{item.location}</span>
                        </>
                    )}
                </p>
            </div>
            <span className="shrink-0 pt-0.5 text-[9px] text-pill-fg/35">{item.source}</span>
            {item.localId && (
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`Borrar ${item.title}`}
                    onPress={() => removeEvent(item.localId!)}
                    className="size-5 min-w-0 rounded-full text-pill-fg/40 opacity-0 hover:text-red-400 group-hover:opacity-100 data-[focus-visible=true]:opacity-100"
                >
                    <Trash2 className="size-3" />
                </Button>
            )}
        </li>
    );
}

// Hora "HH:MM" de un día -> ms
const at = (day: Date, hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
};

function NewEventForm({ day, onDone }: { day: Date; onDone: () => void }) {
    const addEvent = useCalendarStore((s) => s.addEvent);
    const [title, setTitle] = useState("");
    const [start, setStart] = useState(""); // vacío = todo el día
    const [end, setEnd] = useState("");

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!title.trim()) return;
        const allDay = !start;
        const startMs = allDay ? at(day, "00:00") : at(day, start);
        const endMs = allDay ? startMs + DAY : end && at(day, end) > startMs ? at(day, end) : startMs + 60 * 60_000;
        addEvent({ title: title.trim(), start: startMs, end: endMs, allDay });
        onDone();
    };

    const timeInput = "w-full rounded-lg bg-pill-fg/5 px-2 py-1 text-[11px] tabular-nums outline-none focus:bg-pill-fg/10";

    return (
        <form onSubmit={submit} className="flex flex-col gap-1.5 rounded-xl bg-pill-fg/5 p-2">
            <input
                data-autofocus
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Nuevo evento"
                aria-label="Título del evento"
                className="rounded-lg bg-transparent px-1 text-xs outline-none placeholder:text-pill-fg/35"
            />
            <div className="flex items-center gap-1.5 text-[10px] text-pill-fg/50">
                <input type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Empieza" className={timeInput} />
                –
                <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Termina" disabled={!start} className={`${timeInput} disabled:opacity-40`} />
                <Button type="submit" size="sm" isDisabled={!title.trim()} className="h-6 shrink-0 rounded-lg bg-pill-accent px-2.5 text-[11px] text-pill-on-accent">
                    Añadir
                </Button>
            </div>
            <p className="px-1 text-[10px] text-pill-fg/35">Sin hora = todo el día</p>
        </form>
    );
}
