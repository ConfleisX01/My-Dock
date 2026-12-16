import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ClockPeek } from "./peeks";
import { AlarmClock, Clock, Flag, Moon, Pause, Play, Plus, RotateCcw, Sun, Timer, Trash2, X } from "lucide-react";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import {
    dayShift, formatStopwatch, isNight, offsetFromLocal, offsetLabel, searchZones, SUGGESTED_ZONES, timeIn, zoneLabel, zoneRegion,
} from "@/lib/clock";
import { formatWhen } from "@/lib/reminders";
import { useClockStore, useStopwatchStore, stopwatchElapsed, type ClockTab } from "@/stores/clock.store";
import { useProductivityStore } from "@/stores/productivity.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useWidgetsStore } from "@/stores/widgets.store";

const LOCALE = "es-MX";
const timeFormat = new Intl.DateTimeFormat(LOCALE, { hour: "numeric", minute: "2-digit", hour12: true });
const secondsFormat = new Intl.DateTimeFormat(LOCALE, { second: "2-digit" });
const fullDate = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long" });

// Las alarmas son recordatorios con este título (avisan fijos, con sonido, y pasan No molestar)
const ALARM = "Alarma";

function splitTime(now: Date) {
    const parts = timeFormat.formatToParts(now);
    const hhmm = parts.filter((p) => ["hour", "literal", "minute"].includes(p.type)).map((p) => p.value).join("").trim();
    return { hhmm, period: parts.find((p) => p.type === "dayPeriod")?.value ?? "" };
}

export function ClockWidget() {
    // Los segundos solo se ven con la píldora abierta: contraída basta con un render por minuto
    const isOpen = useWidgetsStore((s) => s.activeId === "clock");
    const now = useNow(isOpen ? "second" : "minute");
    const { hhmm, period } = splitTime(now);
    // Cronómetro en marcha: la píldora contraída lo indica
    const running = useStopwatchStore((s) => s.startedAt !== null);

    return (
        <PillContainer
            id="clock"
            peek={<ClockPeek />}
            label={`Hora, ${hhmm} ${period}${running ? ", cronómetro en marcha" : ""}`}
            compact={<Clock className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    {running ? <Timer className="w-5 text-pill-accent" /> : <Clock className="w-5" />}
                    <small className="tabular-nums">
                        {hhmm} <span className="text-pill-fg/50">{period}</span>
                    </small>
                </div>
            }
            expanded={<ClockPanel now={now} hhmm={hhmm} period={period} />}
        />
    );
}

const TABS: { id: ClockTab; label: string }[] = [
    { id: "world", label: "Mundo" },
    { id: "stopwatch", label: "Cronómetro" },
    { id: "alarm", label: "Alarma" },
];

function ClockPanel({ now, hhmm, period }: { now: Date; hhmm: string; period: string }) {
    const tab = useClockStore((s) => s.tab);
    const setTab = useClockStore((s) => s.setTab);

    return (
        // Evita que los clics dentro del reloj cierren la píldora
        <div className="flex w-72 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <div>
                <div className="flex items-baseline gap-2">
                    <span className="font-sans text-3xl font-semibold tabular-nums">{hhmm || "--:--"}</span>
                    <span className="font-sans text-sm tabular-nums text-pill-fg/40">{secondsFormat.format(now)}</span>
                    <span className="font-sans text-sm uppercase text-pill-fg/60">{period}</span>
                </div>
                <p className="text-xs text-pill-fg/55 first-letter:uppercase">{fullDate.format(now)}</p>
            </div>

            <div role="tablist" aria-label="Reloj" className="grid grid-cols-3 gap-1 rounded-full bg-pill-fg/5 p-0.5">
                {TABS.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.id}
                        onClick={() => setTab(t.id)}
                        className={`rounded-full py-1 text-[11px] transition-colors ${tab === t.id ? "bg-pill-accent text-pill-on-accent" : "text-pill-fg/60 hover:text-pill-fg"}`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {tab === "world" && <WorldClocks now={now} />}
            {tab === "stopwatch" && <Stopwatch />}
            {tab === "alarm" && <Alarms now={now} />}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Mundo
// ---------------------------------------------------------------------------

function WorldClocks({ now }: { now: Date }) {
    const zones = useClockStore((s) => s.zones);
    const addZone = useClockStore((s) => s.addZone);
    const removeZone = useClockStore((s) => s.removeZone);
    const [query, setQuery] = useState("");
    const results = useMemo(() => searchZones(query).filter((z) => !zones.includes(z)), [query, zones]);

    const add = (zone: string) => {
        addZone(zone);
        setQuery("");
    };

    return (
        <div className="flex flex-col gap-2">
            {zones.length > 0 && (
                <ul className="flex flex-col gap-1">
                    {zones.map((zone) => {
                        const shift = dayShift(zone, now);
                        const night = isNight(zone, now);
                        return (
                            <li key={zone} className="group flex items-center gap-2.5 rounded-xl bg-pill-fg/5 px-3 py-2">
                                {night ? <Moon className="size-3.5 shrink-0 text-indigo-300" /> : <Sun className="size-3.5 shrink-0 text-amber-300" />}
                                <div className="min-w-0 flex-1 leading-tight">
                                    <p className="truncate text-xs font-medium">{zoneLabel(zone)}</p>
                                    <p className="truncate text-[10px] text-pill-fg/45">
                                        {offsetLabel(offsetFromLocal(zone, now))}
                                        {shift && ` · ${shift}`}
                                    </p>
                                </div>
                                <span className="text-sm font-semibold tabular-nums">{timeIn(zone, now)}</span>
                                <Button
                                    isIconOnly
                                    variant="ghost"
                                    size="sm"
                                    aria-label={`Quitar ${zoneLabel(zone)}`}
                                    onPress={() => removeZone(zone)}
                                    className="-mr-1 size-6 min-w-0 rounded-full text-pill-fg/40 opacity-0 hover:text-red-400 group-hover:opacity-100 data-[focus-visible=true]:opacity-100"
                                >
                                    <X className="size-3.5" />
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            )}

            {zones.length < 8 && (
                <div className="flex flex-col gap-1">
                    <label className="flex items-center gap-2 rounded-xl bg-pill-fg/5 px-2.5 py-1.5 focus-within:bg-pill-fg/10">
                        <Plus className="size-3.5 shrink-0 text-pill-fg/45" />
                        <input
                            data-autofocus
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && results[0] && add(results[0])}
                            placeholder="Añadir ciudad (Madrid, Tokio…)"
                            aria-label="Añadir ciudad"
                            className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                        />
                    </label>
                    {results.length > 0 && (
                        <ul className="flex flex-col overflow-hidden rounded-xl bg-pill-fg/5">
                            {results.map((zone) => (
                                <li key={zone}>
                                    <button
                                        type="button"
                                        onClick={() => add(zone)}
                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-pill-fg/10"
                                    >
                                        <span className="min-w-0 flex-1 truncate">
                                            {zoneLabel(zone)} <span className="text-pill-fg/40">{zoneRegion(zone)}</span>
                                        </span>
                                        <span className="tabular-nums text-pill-fg/55">{timeIn(zone, now)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {zones.length === 0 && !query && (
                        <div className="flex flex-wrap gap-1">
                            {SUGGESTED_ZONES.map((zone) => (
                                <button key={zone} type="button" onClick={() => add(zone)} className="rounded-full bg-pill-fg/5 px-2 py-0.5 text-[10px] text-pill-fg/65 hover:bg-pill-fg/10 hover:text-pill-fg">
                                    + {zoneLabel(zone)}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Cronómetro
// ---------------------------------------------------------------------------

function Stopwatch() {
    const { startedAt, accumulated, laps, start, pause, reset, lap } = useStopwatchStore();
    const running = startedAt !== null;
    const display = useRef<HTMLSpanElement>(null);

    // En marcha: el texto se actualiza en cada fotograma sin pasar por React
    useEffect(() => {
        const el = display.current;
        if (!el) return;
        // Se cambia el texto del nodo que ya hay, no el contenido: cambiar textContent crea un nodo
        // nuevo en cada fotograma y despierta a los observadores de las islas (zonas de clic y capa)
        const paint = () => {
            const text = formatStopwatch(stopwatchElapsed({ startedAt, accumulated }));
            const node = el.firstChild;
            if (node?.nodeType === Node.TEXT_NODE) {
                if (node.nodeValue !== text) node.nodeValue = text;
            } else el.textContent = text;
        };
        paint();
        if (startedAt === null) return;
        let frame = requestAnimationFrame(function tick() {
            paint();
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [startedAt, accumulated]);

    // Vueltas: la más rápida y la más lenta se marcan (con 3 o más)
    const splits = laps.map((total, i) => total - (laps[i + 1] ?? 0));
    const fastest = splits.length > 2 ? Math.min(...splits) : null;
    const slowest = splits.length > 2 ? Math.max(...splits) : null;
    const elapsed = stopwatchElapsed({ startedAt, accumulated });

    return (
        <div className="flex flex-col gap-2.5">
            <span ref={display} role="timer" aria-live="off" className="text-center font-sans text-4xl font-light tabular-nums">
                {formatStopwatch(elapsed)}
            </span>
            <div className="flex justify-center gap-2">
                {running ? (
                    <>
                        <Button size="sm" onPress={lap} className="h-8 gap-1.5 rounded-full bg-pill-fg/10 px-4 text-xs text-pill-fg">
                            <Flag className="size-3.5" />
                            Vuelta
                        </Button>
                        <Button size="sm" onPress={pause} className="h-8 gap-1.5 rounded-full bg-pill-accent px-4 text-xs font-semibold text-pill-on-accent">
                            <Pause className="size-3.5" fill="currentColor" />
                            Pausar
                        </Button>
                    </>
                ) : (
                    <>
                        {elapsed > 0 && (
                            <Button size="sm" onPress={reset} className="h-8 gap-1.5 rounded-full bg-pill-fg/10 px-4 text-xs text-pill-fg">
                                <RotateCcw className="size-3.5" />
                                Reiniciar
                            </Button>
                        )}
                        <Button size="sm" onPress={start} className="h-8 gap-1.5 rounded-full bg-pill-accent px-4 text-xs font-semibold text-pill-on-accent">
                            <Play className="size-3.5" fill="currentColor" />
                            {elapsed > 0 ? "Seguir" : "Iniciar"}
                        </Button>
                    </>
                )}
            </div>
            {laps.length > 0 && (
                <ol className="flex max-h-36 flex-col overflow-y-auto rounded-xl bg-pill-fg/5 px-3 py-1 text-xs tabular-nums [scrollbar-width:thin]">
                    {laps.map((total, i) => {
                        const split = splits[i];
                        const tone = split === fastest ? "text-emerald-400" : split === slowest ? "text-red-400" : "";
                        return (
                            <li key={laps.length - i} className="flex justify-between border-b border-pill-fg/5 py-1 last:border-0">
                                <span className="text-pill-fg/50">Vuelta {laps.length - i}</span>
                                <span className={tone}>{formatStopwatch(split)}</span>
                                <span className="text-pill-fg/40">{formatStopwatch(total)}</span>
                            </li>
                        );
                    })}
                </ol>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Alarma (un recordatorio con su propio título: ver useReminders)
// ---------------------------------------------------------------------------

// Próxima vez que el reloj marque esa hora (hoy si aún no ha pasado; si no, mañana)
function nextTime(hhmm: string, now: Date) {
    const [h, m] = hhmm.split(":").map(Number);
    const at = new Date(now);
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    return at.getTime();
}

function Alarms({ now }: { now: Date }) {
    const reminders = useRemindersStore((s) => s.reminders);
    const add = useRemindersStore((s) => s.add);
    const remove = useRemindersStore((s) => s.remove);
    const [time, setTime] = useState("");
    const [label, setLabel] = useState("");

    const alarms = reminders.filter((r) => !r.done && r.text.startsWith(ALARM)).sort((a, b) => a.at - b.at);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!time) return;
        add(label.trim() ? `${ALARM} · ${label.trim()}` : ALARM, nextTime(time, now));
        setTime("");
        setLabel("");
    };

    return (
        <div className="flex flex-col gap-2">
            <form onSubmit={submit} className="flex items-center gap-1.5">
                <input
                    data-autofocus
                    type="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    aria-label="Hora de la alarma"
                    className="rounded-lg bg-pill-fg/5 px-2 py-1.5 text-xs tabular-nums outline-none focus:bg-pill-fg/10"
                />
                <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Nombre (opcional)"
                    aria-label="Nombre de la alarma"
                    className="min-w-0 flex-1 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/35 focus:bg-pill-fg/10"
                />
                <Button type="submit" isIconOnly size="sm" isDisabled={!time} aria-label="Poner alarma" className="size-8 min-w-0 rounded-lg bg-pill-accent text-pill-on-accent disabled:bg-pill-fg/10 disabled:text-pill-fg/30">
                    <AlarmClock className="size-4" />
                </Button>
            </form>
            {time && <p className="px-1 text-[10px] text-pill-fg/45">Sonará {formatWhen(nextTime(time, now), now)}</p>}

            {alarms.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-pill-fg/40">Sin alarmas</p>
            ) : (
                <ul className="flex flex-col gap-1">
                    {alarms.map((a) => (
                        <li key={a.id} className="group flex items-center gap-2.5 rounded-xl bg-pill-fg/5 px-3 py-2 text-xs">
                            <AlarmClock className="size-3.5 shrink-0 text-amber-400" />
                            <div className="min-w-0 flex-1 leading-tight">
                                <p className="truncate font-medium">{a.text === ALARM ? "Alarma" : a.text.slice(ALARM.length + 3)}</p>
                                <p className="text-[10px] tabular-nums text-pill-fg/45">{formatWhen(a.at, now)}</p>
                            </div>
                            <Button isIconOnly variant="ghost" size="sm" aria-label="Quitar alarma" onPress={() => remove(a.id)} className="size-6 min-w-0 rounded-full text-pill-fg/40 opacity-0 hover:text-red-400 group-hover:opacity-100 data-[focus-visible=true]:opacity-100">
                                <Trash2 className="size-3.5" />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}

            <button
                type="button"
                onClick={() => {
                    useProductivityStore.getState().setSection("timer");
                    useWidgetsStore.getState().open("productivity");
                }}
                className="flex items-center gap-1.5 self-start px-1 text-[11px] text-pill-accent hover:underline"
            >
                <Timer className="size-3" />
                ¿Una cuenta atrás? Abrir el temporizador
            </button>
        </div>
    );
}
