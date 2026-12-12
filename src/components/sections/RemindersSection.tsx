import { useMemo, useState, type FormEvent } from "react";
import { AlarmClock, CalendarClock, Check, Plus, Repeat, Trash2 } from "lucide-react";
import { Button } from "@heroui/react";
import { useNow } from "@/hooks/useNow";
import { formatWhen, parseReminder } from "@/lib/reminders";
import { useRemindersStore, type Reminder, type ReminderRepeat } from "@/stores/reminders.store";
import { SectionHeader } from "./SectionHeader";

const MIN = 60_000;
const REPEAT_LABEL: Record<ReminderRepeat, string> = { none: "Sin repetir", daily: "Cada día", weekly: "Cada semana" };

// Atajos de hora (además de escribirla: "en 20 min", "mañana a las 10")
function quickTimes(now: Date) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    return [
        { label: "10 min", at: now.getTime() + 10 * MIN },
        { label: "1 h", at: now.getTime() + 60 * MIN },
        { label: "Mañana 9:00", at: tomorrow.getTime() },
    ];
}

// <input type="datetime-local"> trabaja con la hora local sin zona: "2026-11-29T17:30"
const toLocalInput = (ms: number) => {
    const d = new Date(ms - new Date(ms).getTimezoneOffset() * MIN);
    return d.toISOString().slice(0, 16);
};

/** Recordatorios: se escriben en lenguaje natural y avisan en la isla a su hora (ver useReminders). */
export function RemindersSection() {
    const reminders = useRemindersStore((s) => s.reminders);
    const add = useRemindersStore((s) => s.add);
    const clearDone = useRemindersStore((s) => s.clearDone);
    const now = useNow("minute");
    const [input, setInput] = useState("");
    const [picked, setPicked] = useState<number | null>(null); // hora elegida con un atajo o el selector
    const [showDone, setShowDone] = useState(false);

    const parsed = useMemo(() => parseReminder(input, now), [input, now]);
    const at = picked ?? parsed.at;
    const text = (picked !== null ? input.trim() : parsed.text) || input.trim();
    const canAdd = !!text && at !== null && at > now.getTime();

    const upcoming = reminders.filter((r) => !r.done).sort((a, b) => a.at - b.at);
    const done = reminders.filter((r) => r.done).sort((a, b) => b.at - a.at);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!canAdd) return;
        add(text, at!);
        setInput("");
        setPicked(null);
    };

    return (
        // Evita que los clics cierren la píldora
        <div className="flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <SectionHeader title="Recordatorios" description="Te avisan en la isla a su hora" />

            <form onSubmit={submit} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 rounded-xl bg-pill-fg/5 py-1 pl-3 pr-1 focus-within:bg-pill-fg/10">
                    <input
                        data-autofocus
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder="Llamar a Ana mañana a las 10…"
                        aria-label="Nuevo recordatorio"
                        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-pill-fg/35"
                    />
                    <Button
                        type="submit"
                        isIconOnly
                        size="sm"
                        isDisabled={!canAdd}
                        aria-label="Añadir recordatorio"
                        className="size-7 min-w-0 rounded-lg bg-pill-accent text-pill-on-accent disabled:bg-pill-fg/10 disabled:text-pill-fg/30"
                    >
                        <Plus className="size-4" />
                    </Button>
                </div>

                {/* Cuándo: lo entendido del texto, o un atajo / el selector */}
                <div className="flex flex-wrap items-center gap-1">
                    <span
                        className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
                            at !== null ? "bg-pill-accent/15 text-pill-fg" : "text-pill-fg/40"
                        }`}
                    >
                        <AlarmClock className="size-3" />
                        {at !== null ? formatWhen(at, now) : input.trim() ? "¿Cuándo?" : "Escribe cuándo o elige:"}
                    </span>
                    {quickTimes(now).map((q) => (
                        <button
                            key={q.label}
                            type="button"
                            onClick={() => setPicked(q.at)}
                            className="rounded-full bg-pill-fg/5 px-2 py-0.5 text-[10px] text-pill-fg/70 hover:bg-pill-fg/10 hover:text-pill-fg"
                        >
                            {q.label}
                        </button>
                    ))}
                    <label className="relative flex cursor-pointer items-center rounded-full bg-pill-fg/5 px-1.5 py-0.5 text-pill-fg/70 hover:bg-pill-fg/10" title="Elegir fecha y hora">
                        <CalendarClock className="size-3" />
                        <input
                            type="datetime-local"
                            aria-label="Elegir fecha y hora"
                            min={toLocalInput(now.getTime())}
                            value={picked !== null ? toLocalInput(picked) : ""}
                            onChange={(e) => setPicked(e.target.value ? new Date(e.target.value).getTime() : null)}
                            className="absolute inset-0 cursor-pointer opacity-0"
                        />
                    </label>
                </div>
            </form>

            {upcoming.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-pill-fg/40">Sin recordatorios pendientes</p>
            ) : (
                <ul className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">
                    {upcoming.map((r) => (
                        <ReminderRow key={r.id} reminder={r} now={now} />
                    ))}
                </ul>
            )}

            {done.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-pill-fg/40">
                    <button type="button" onClick={() => setShowDone((v) => !v)} className="hover:text-pill-fg">
                        {showDone ? "Ocultar" : "Ver"} pasados ({done.length})
                    </button>
                    <button type="button" onClick={clearDone} className="hover:text-pill-fg">Limpiar pasados</button>
                </div>
            )}
            {showDone && done.length > 0 && (
                <ul className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5 opacity-70">
                    {done.map((r) => (
                        <ReminderRow key={r.id} reminder={r} now={now} />
                    ))}
                </ul>
            )}
        </div>
    );
}

function ReminderRow({ reminder, now }: { reminder: Reminder; now: Date }) {
    const toggleDone = useRemindersStore((s) => s.toggleDone);
    const remove = useRemindersStore((s) => s.remove);
    const cycleRepeat = useRemindersStore((s) => s.cycleRepeat);

    return (
        <li className="group flex items-center gap-2 px-3 py-2 text-xs">
            <button
                type="button"
                onClick={() => toggleDone(reminder.id)}
                aria-label={reminder.done ? "Marcar como pendiente" : "Marcar como hecho"}
                className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    reminder.done ? "border-pill-accent bg-pill-accent text-pill-on-accent" : "border-pill-fg/30 hover:border-pill-accent"
                }`}
            >
                {reminder.done && <Check className="size-3" strokeWidth={3} />}
            </button>
            <div className="min-w-0 flex-1 leading-tight">
                <p className={`truncate ${reminder.done ? "text-pill-fg/40 line-through" : "text-pill-fg/85"}`}>{reminder.text}</p>
                <p className="flex items-center gap-1 text-[10px] tabular-nums text-pill-fg/45">
                    {formatWhen(reminder.at, now)}
                    {reminder.repeat !== "none" && (
                        <>
                            <Repeat className="size-2.5" />
                            {REPEAT_LABEL[reminder.repeat].toLowerCase()}
                        </>
                    )}
                </p>
            </div>
            <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`Repetir: ${REPEAT_LABEL[reminder.repeat]} (cambiar)`}
                    onPress={() => cycleRepeat(reminder.id)}
                    className={`size-6 min-w-0 rounded-full hover:bg-pill-fg/10 ${reminder.repeat !== "none" ? "text-pill-accent" : "text-pill-fg/40 hover:text-pill-fg"}`}
                >
                    <Repeat className="size-3.5" />
                </Button>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label="Eliminar recordatorio"
                    onPress={() => remove(reminder.id)}
                    className="size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-red-400"
                >
                    <Trash2 className="size-3.5" />
                </Button>
            </div>
        </li>
    );
}
