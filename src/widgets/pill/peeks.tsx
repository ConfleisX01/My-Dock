// Vistas previas de las píldoras (ver PillPeek): un resumen al dejar el puntero encima.
// Solo se montan mientras se ven, así que sus temporizadores no corren el resto del tiempo.
import type { ReactNode } from "react";
import { AlarmClock, Bell, CheckSquare, Clipboard, Pause, Play, SkipBack, SkipForward, Timer } from "lucide-react";
import { useNow } from "@/hooks/useNow";
import { agenda, formatSpan } from "@/lib/calendar/agenda";
import { formatStopwatch, offsetLabel, offsetFromLocal, timeIn, zoneLabel } from "@/lib/clock";
import { formatWhen } from "@/lib/reminders";
import { formatClock } from "@/lib/timer";
import { formatAgo } from "@/components/notification/accent";
import { useClipboardStore } from "@/stores/clipboard.store";
import { stopwatchElapsed, useClockStore, useStopwatchStore } from "@/stores/clock.store";
import { useCalendarStore } from "@/stores/calendar.store";
import { currentPosition, useMediaStore } from "@/stores/media.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useSystemStore } from "@/stores/system.store";
import { useThemeStore } from "@/stores/theme.store";
import { PHASE_LABEL, timerRemaining, useTimerStore } from "@/stores/timer.store";
import { useTodoStore } from "@/stores/todo.store";

const fullDate = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" });
const dayLabel = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short" });

function Title({ children }: { children: ReactNode }) {
    return <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-pill-fg/45">{children}</p>;
}

function Empty({ children }: { children: ReactNode }) {
    return <p className="text-pill-fg/45">{children}</p>;
}

function Row({ left, right, dot }: { left: ReactNode; right?: ReactNode; dot?: string }) {
    return (
        <div className="flex items-center gap-2 py-0.5">
            {dot && <span className="size-1.5 shrink-0 rounded-full" style={{ background: dot }} />}
            <span className="min-w-0 flex-1 truncate">{left}</span>
            {right && <span className="shrink-0 tabular-nums text-pill-fg/55">{right}</span>}
        </div>
    );
}

const Hint = () => <p className="mt-2 text-[10px] text-pill-fg/35">Clic para abrir</p>;

// ---------------------------------------------------------------------------

export function ClockPeek() {
    const now = useNow("second");
    const zones = useClockStore((s) => s.zones);
    const stopwatch = useStopwatchStore();
    const running = stopwatch.startedAt !== null;

    return (
        <>
            <p className="font-medium first-letter:uppercase">{fullDate.format(now)}</p>
            {zones.length > 0 && (
                <div className="mt-2 border-t border-pill-fg/10 pt-2">
                    {zones.slice(0, 4).map((z) => (
                        <Row key={z} left={zoneLabel(z)} right={`${timeIn(z, now)} · ${offsetLabel(offsetFromLocal(z, now))}`} />
                    ))}
                </div>
            )}
            {(running || stopwatch.accumulated > 0) && (
                <div className="mt-2 flex items-center gap-1.5 border-t border-pill-fg/10 pt-2 text-pill-accent">
                    <Timer className="size-3.5" />
                    <span className="tabular-nums">{formatStopwatch(stopwatchElapsed(stopwatch))}</span>
                    <span className="text-pill-fg/45">{running ? "en marcha" : "en pausa"}</span>
                </div>
            )}
            <Hint />
        </>
    );
}

export function CalendarPeek() {
    const now = useNow("minute");
    // Se vuelve a calcular cuando cambian los calendarios
    useCalendarStore((s) => s.cache);
    useCalendarStore((s) => s.events);
    const accent = useThemeStore((s) => s.pill.accent);
    const t = now.getTime();
    const upcoming = agenda(t, t + 7 * 86_400_000, accent).filter((i) => i.end > t).slice(0, 4);

    return (
        <>
            <Title>Próximos eventos</Title>
            {upcoming.length === 0 ? (
                <Empty>Nada en los próximos 7 días</Empty>
            ) : (
                upcoming.map((i) => (
                    <Row key={i.key} dot={i.color} left={i.title} right={i.allDay ? dayLabel.format(new Date(i.start)) : formatWhen(i.start, now)} />
                ))
            )}
            {upcoming[0] && !upcoming[0].allDay && <p className="mt-1 text-[10px] text-pill-fg/40">{formatSpan(upcoming[0])}</p>}
            <Hint />
        </>
    );
}

export function WeatherPeek({ temperature, label, high, low, rain, place }: {
    temperature: string;
    label: string;
    high?: string;
    low?: string;
    rain?: number | null;
    place?: string;
}) {
    return (
        <>
            {place && <Title>{place}</Title>}
            <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums">{temperature}</span>
                <span className="text-pill-fg/70">{label}</span>
            </div>
            <p className="mt-0.5 tabular-nums text-pill-fg/55">
                {high && low && `Máx. ${high} · mín. ${low}`}
                {rain != null && ` · lluvia ${rain}%`}
            </p>
            <Hint />
        </>
    );
}

export function PlayerPeek() {
    const track = useMediaStore((s) => s.track);
    const isPlaying = useMediaStore((s) => s.isPlaying);
    const timeline = useMediaStore((s) => s.timeline);
    const now = useNow("second", isPlaying);
    if (!track) return null;

    const send = (command: "toggle" | "next" | "previous") => (e: { stopPropagation: () => void }) => {
        e.stopPropagation(); // los controles no abren la píldora
        window.dockApi?.mediaCommand(command);
    };
    const progress = timeline ? currentPosition(timeline, isPlaying, now.getTime()) / timeline.durationMs : null;
    const button = "flex size-7 items-center justify-center rounded-full outline-none transition hover:bg-pill-fg/10 focus-visible:ring-2 focus-visible:ring-pill-accent/60 disabled:opacity-30";

    return (
        <>
            <div className="flex items-center gap-2.5">
                {track.coverUrl && <img src={track.coverUrl} alt="" draggable={false} className="size-10 shrink-0 rounded-lg object-cover" />}
                <div className="min-w-0 leading-tight">
                    <p className="truncate font-semibold">{track.title}</p>
                    <p className="truncate text-pill-fg/55">{track.artist}</p>
                </div>
            </div>
            {progress !== null && (
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-pill-fg/15">
                    <div className="h-full rounded-full bg-pill-accent" style={{ width: `${Math.min(progress, 1) * 100}%` }} />
                </div>
            )}
            <div className="mt-1.5 flex items-center justify-center gap-1">
                <button type="button" aria-label="Anterior" disabled={!track.canPrevious} onClick={send("previous")} className={button}>
                    <SkipBack className="size-3.5" fill="currentColor" />
                </button>
                <button type="button" aria-label={isPlaying ? "Pausar" : "Reproducir"} onClick={send("toggle")} className={`${button} size-8 bg-pill-accent text-pill-on-accent hover:bg-pill-accent hover:brightness-110`}>
                    {isPlaying ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4 translate-x-px" fill="currentColor" />}
                </button>
                <button type="button" aria-label="Siguiente" disabled={!track.canNext} onClick={send("next")} className={button}>
                    <SkipForward className="size-3.5" fill="currentColor" />
                </button>
            </div>
        </>
    );
}

export function NotificationsPeek() {
    const notifications = useNotificationStore((s) => s.notifications);

    return (
        <>
            <Title>{notifications.length ? `${notifications.length} sin leer` : "Notificaciones"}</Title>
            {notifications.length === 0 ? (
                <Empty>Sin notificaciones</Empty>
            ) : (
                notifications.slice(0, 3).map((n) => (
                    <div key={n.id} className="py-0.5 leading-tight">
                        <p className="flex gap-1.5 text-[10px] text-pill-fg/50">
                            <Bell className="size-3 shrink-0" />
                            <span className="truncate">{n.source ?? "Sistema"}</span>
                            <span className="ml-auto shrink-0">{formatAgo(n.receivedAt)}</span>
                        </p>
                        <p className="truncate">{n.title}</p>
                    </div>
                ))
            )}
            <Hint />
        </>
    );
}

const GB = 1024 ** 3;
const rate = (bytes: number) => (bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB/s` : `${(bytes / 1024 ** 2).toFixed(1)} MB/s`);

export function SystemPeek() {
    const last = useSystemStore((s) => s.history[s.history.length - 1]);
    if (!last) return <Empty>Midiendo…</Empty>;
    const pct = (v: number | null) => (v === null ? "--" : `${Math.round(v)}%`);

    return (
        <>
            <Row left="CPU" right={pct(last.cpu)} />
            <Row left="Memoria" right={`${pct(last.ram.total ? (last.ram.used / last.ram.total) * 100 : null)} · ${(last.ram.used / GB).toFixed(1)} GB`} />
            <Row left="GPU" right={last.gpu === null ? "—" : pct(last.gpu)} />
            <Row left="Red" right={`↓ ${rate(last.net.down)}  ↑ ${rate(last.net.up)}`} />
            <Hint />
        </>
    );
}

export function ProductivityPeek() {
    const now = useNow("second");
    // Los selectores devuelven los arrays del store tal cual (uno nuevo en cada llamada daría un bucle de renders)
    const tasks = useTodoStore((s) => s.tasks);
    const reminders = useRemindersStore((s) => s.reminders);
    const pending = tasks.filter((t) => !t.done);
    const nextReminder = reminders.filter((r) => !r.done).sort((a, b) => a.at - b.at)[0];
    const timer = useTimerStore();

    return (
        <>
            <div className="flex items-center gap-1.5">
                <CheckSquare className="size-3.5 text-pill-fg/55" />
                <span>{pending.length ? `${pending.length} ${pending.length === 1 ? "tarea pendiente" : "tareas pendientes"}` : "Sin tareas pendientes"}</span>
            </div>
            {pending.slice(0, 2).map((t) => (
                <p key={t.id} className="truncate pl-5 text-pill-fg/60">· {t.title}</p>
            ))}
            {nextReminder && (
                <div className="mt-1.5 flex items-center gap-1.5">
                    <AlarmClock className="size-3.5 text-amber-400" />
                    <span className="min-w-0 flex-1 truncate">{nextReminder.text}</span>
                    <span className="shrink-0 text-pill-fg/50">{formatWhen(nextReminder.at, now)}</span>
                </div>
            )}
            {timer.status !== "idle" && (
                <div className="mt-1.5 flex items-center gap-1.5 text-pill-accent">
                    <Timer className="size-3.5" />
                    <span>{PHASE_LABEL[timer.phase]}</span>
                    <span className="ml-auto tabular-nums">{formatClock(timerRemaining(timer, now.getTime()))}</span>
                </div>
            )}
            <Hint />
        </>
    );
}

export function ClipboardPeek() {
    const items = useClipboardStore((s) => s.items).slice(0, 2);

    return (
        <>
            <Title>Último copiado</Title>
            {items.length === 0 ? (
                <Empty>Nada todavía</Empty>
            ) : (
                items.map((item) => (
                    <div key={item.id} className="flex items-start gap-1.5 py-0.5">
                        <Clipboard className="mt-0.5 size-3 shrink-0 text-pill-fg/45" />
                        {item.kind === "image" ? (
                            <img src={item.thumb} alt="" className="max-h-12 rounded" />
                        ) : (
                            <span className="line-clamp-2 break-words">{item.text}</span>
                        )}
                    </div>
                ))
            )}
            <Hint />
        </>
    );
}
