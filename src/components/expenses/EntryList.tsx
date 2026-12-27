import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Search, Trash2, X } from "lucide-react";
import { Button } from "@heroui/react";
import { Segmented, SettingsSwitch } from "@/components/sections/SettingsControls";
import {
    SKIP_TEXT, ACCOUNTS, accountOf, categoryOf, counts, dayAt, dayIndex, entryTitle, inPesos, merchantKey, money, type AccountId, type Entry, type Flow,
    type Period,
} from "@/lib/expenses";
import { isoDate } from "@/lib/subscriptions";
import { useExpensesStore } from "@/stores/expenses.store";
import { CategoryIcon } from "./CategoryIcon";
import { CategoryPicker } from "./CategoryPicker";
import { FIELD, clockTime, parseAmount, timeFormat, type EntryFilter } from "./fields";

// Los movimientos del mes, por día (es la tabla con todos los datos de la gráfica). Un clic abre el
// editor: la categoría (y si vale para todos los de ese comercio), la nota, el monto, la fecha, si
// cuenta en los totales y el aviso original

// Verde para lo que entra, legible con cualquier tema (el signo + también lo dice)
const INCOME = "color-mix(in srgb, #10b981 72%, var(--pill-fg))";
const dayTitle = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long" });
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const PAGE = 60;

function dayLabel(date: Date) {
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return "Hoy";
    if (date.toDateString() === yesterday.toDateString()) return "Ayer";
    const text = dayTitle.format(date);
    return text[0].toUpperCase() + text.slice(1);
}

const blurOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
};

function EntryEditor({ entry, onClose }: { entry: Entry; onClose: () => void }) {
    const update = useExpensesStore((s) => s.update);
    const remove = useExpensesStore((s) => s.remove);
    const [learn, setLearn] = useState(true);
    const [note, setNote] = useState(entry.note ?? "");
    const [amount, setAmount] = useState(entry.amount.toFixed(2));
    const [sure, setSure] = useState(false);
    const who = entry.merchant ?? entry.note;
    const learnable = merchantKey(who) !== null;
    const date = new Date(entry.at);

    const saveNote = () => {
        const text = note.trim();
        if ((entry.note ?? "") !== text) update(entry.id, { note: text || null });
    };
    const saveAmount = () => {
        const value = parseAmount(amount);
        if (value !== null && value !== entry.amount) update(entry.id, { amount: value });
        else setAmount(entry.amount.toFixed(2));
    };
    const saveWhen = (day: string, time: string) => {
        const at = new Date(`${day}T${time || "12:00"}`).getTime();
        if (Number.isFinite(at) && at !== entry.at) update(entry.id, { at });
    };

    return (
        <div className="flex flex-col gap-3 border-t border-pill-fg/5 bg-pill-fg/[0.03] px-3 py-3 text-xs">
            <CategoryPicker flow={entry.flow} value={entry.category} onChange={(category) => update(entry.id, { category }, learn)} />
            {learnable && (
                <label className="flex items-center gap-2 text-[11px] text-pill-fg/60">
                    <input type="checkbox" checked={learn} onChange={(e) => setLearn(e.target.checked)} className="accent-(--pill-accent)" />
                    Al cambiarla, también para los demás de «{who}» y los que lleguen
                </label>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    onBlur={saveNote}
                    onKeyDown={blurOnEnter}
                    placeholder={entry.merchant ? `Una nota (si no, se ve «${entry.merchant}»)` : "Qué fue"}
                    aria-label="Nota"
                    className={`${FIELD} min-w-40 flex-1`}
                />
                <input value={amount} onChange={(e) => setAmount(e.target.value)} onBlur={saveAmount} onKeyDown={blurOnEnter} inputMode="decimal" aria-label="Monto" className={`${FIELD} w-24 tabular-nums`} />
                <input type="date" value={isoDate(date)} onChange={(e) => saveWhen(e.target.value, clockTime(date))} aria-label="Día" className={`${FIELD} scheme-dark`} />
                <input type="time" value={clockTime(date)} onChange={(e) => saveWhen(isoDate(date), e.target.value)} aria-label="Hora" className={`${FIELD} scheme-dark`} />
            </div>
            <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-pill-fg/60">
                    {entry.skip === "own"
                        ? "Entre tus cuentas: no es un gasto ni un ingreso (lo vio el dock)"
                        : entry.skip === "card"
                          ? "El pago de tu tarjeta: sus compras ya cuentan"
                          : entry.skip === "user"
                            ? "No cuenta en los totales"
                            : "Cuenta en los totales"}
                </p>
                <SettingsSwitch label="Cuenta en los totales" isSelected={entry.skip === null} onChange={(on) => update(entry.id, { skip: on ? null : "user" })} />
            </div>
            {entry.text && (
                <p className="whitespace-pre-line rounded-lg bg-pill-fg/5 px-2.5 py-2 text-[11px] leading-relaxed text-pill-fg/55">
                    <span className="text-pill-fg/40">El aviso de {accountOf(entry.account).name}: </span>
                    {entry.text}
                </p>
            )}
            <div className="flex items-center justify-between">
                <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => (sure ? remove(entry.id) : setSure(true))}
                    className="h-7 gap-1 px-2.5 text-xs text-red-500 hover:bg-red-500/10"
                >
                    <Trash2 className="size-3.5" />
                    {sure ? "Pulsa otra vez para borrarlo" : "Borrar"}
                </Button>
                <Button size="sm" variant="secondary" onPress={onClose} className="h-7 px-3 text-xs">
                    Listo
                </Button>
            </div>
        </div>
    );
}

function EntryRow({ entry, open, onToggle, usdRate }: { entry: Entry; open: boolean; onToggle: () => void; usdRate: number }) {
    const sign = entry.flow === "out" ? "−" : "+";
    const title = entryTitle(entry);
    const detail = [categoryOf(entry.category).name, accountOf(entry.account).name, entry.detail, timeFormat.format(entry.at)].filter(Boolean).join(" · ");
    // Por qué no cuenta (si el título ya lo dice, como «Pago de tu tarjeta», basta con «No cuenta»)
    const why = entry.skip ? (SKIP_TEXT[entry.skip] === title ? SKIP_TEXT.user : SKIP_TEXT[entry.skip]) : null;
    return (
        <div>
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                className="flex w-full items-center gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-pill-fg/5 focus-visible:bg-pill-fg/8"
            >
                <CategoryIcon id={entry.category} />
                <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[13px] text-pill-fg/90">{title}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-pill-fg/45">{detail}</span>
                </span>
                <span className="shrink-0 text-right leading-tight">
                    <span
                        className={`block text-[13px] font-semibold tabular-nums ${entry.skip ? "text-pill-fg/40 line-through decoration-pill-fg/30" : ""}`}
                        style={!entry.skip && entry.flow === "in" ? { color: INCOME } : undefined}
                    >
                        {sign}
                        {money(entry.amount, entry.currency)}
                    </span>
                    {why ? (
                        <span className="block text-[10px] text-pill-fg/40">{why}</span>
                    ) : entry.currency === "USD" ? (
                        <span className="block text-[10px] text-pill-fg/40">≈ {money(inPesos(entry, usdRate))}</span>
                    ) : null}
                </span>
            </button>
            {open && <EntryEditor entry={entry} onClose={onToggle} />}
        </div>
    );
}

function Chip({ children, onClear }: { children: ReactNode; onClear: () => void }) {
    return (
        <span className="flex h-6 items-center gap-1 rounded-full bg-pill-accent/15 pr-1 pl-2.5 text-[11px] text-pill-fg">
            {children}
            <button type="button" onClick={onClear} aria-label="Quitar el filtro" className="flex size-4 items-center justify-center rounded-full hover:bg-pill-fg/10">
                <X className="size-3" />
            </button>
        </span>
    );
}

export function EntryList({ entries, period, filter, onFilter, usdRate, header }: {
    /** Los del periodo, del más reciente al más antiguo (también los que no cuentan) */
    entries: Entry[];
    period: Period;
    filter: EntryFilter;
    onFilter: (patch: Partial<EntryFilter>) => void;
    usdRate: number;
    /** Lo de encima de la lista (el formulario para apuntar) */
    header?: ReactNode;
}) {
    const [open, setOpen] = useState<string | null>(null);
    const [limit, setLimit] = useState(PAGE);
    const query = fold(filter.text.trim());

    const shown = entries.filter((e) => {
        if (filter.category && e.category !== filter.category) return false;
        if (filter.flow && e.flow !== filter.flow) return false;
        if (filter.account && e.account !== filter.account) return false;
        if (filter.day !== null && dayIndex(period, e.at) !== filter.day) return false;
        if (!query) return true;
        return [entryTitle(e), e.merchant ?? "", e.note ?? "", categoryOf(e.category).name, accountOf(e.account).name].some((t) => fold(t).includes(query));
    });

    // Por día, con lo gastado ese día (lo que cuenta)
    const days: { key: string; date: Date; spent: number; items: Entry[] }[] = [];
    for (const entry of shown.slice(0, limit)) {
        const date = new Date(entry.at);
        const key = date.toDateString();
        let day = days[days.length - 1];
        if (!day || day.key !== key) {
            day = { key, date, spent: 0, items: [] };
            days.push(day);
        }
        day.items.push(entry);
    }
    for (const day of days) day.spent = shown.filter((e) => new Date(e.at).toDateString() === day.key && e.flow === "out" && counts(e)).reduce((sum, e) => sum + inPesos(e, usdRate), 0);

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <label className="relative min-w-44 flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-pill-fg/35" />
                    <input
                        value={filter.text}
                        onChange={(e) => onFilter({ text: e.target.value })}
                        placeholder="Buscar: OXXO, Uber, Ana…"
                        aria-label="Buscar en los movimientos"
                        className={`${FIELD} w-full pl-8`}
                    />
                </label>
                <Segmented<"all" | Flow>
                    label="Gastos o ingresos"
                    value={filter.flow ?? "all"}
                    onChange={(v) => onFilter({ flow: v === "all" ? null : v })}
                    options={[
                        { value: "all", label: "Todo" },
                        { value: "out", label: "Gastos" },
                        { value: "in", label: "Ingresos" },
                    ]}
                />
                <Segmented<"all" | AccountId>
                    label="Cuenta"
                    value={filter.account ?? "all"}
                    onChange={(v) => onFilter({ account: v === "all" ? null : v })}
                    options={[{ value: "all", label: "Todas" }, ...ACCOUNTS.map((a) => ({ value: a.id, label: a.name }))]}
                />
            </div>
            {(filter.category || filter.day !== null) && (
                <div className="flex flex-wrap items-center gap-1.5">
                    {filter.category && <Chip onClear={() => onFilter({ category: null })}>{categoryOf(filter.category).name}</Chip>}
                    {filter.day !== null && <Chip onClear={() => onFilter({ day: null })}>{dayLabel(dayAt(period, filter.day))}</Chip>}
                </div>
            )}

            <div className="flex flex-col overflow-hidden rounded-xl bg-pill-fg/5">
                {header}
                {days.map((day) => (
                    <section key={day.key} className="border-t border-pill-fg/5 first:border-t-0">
                        <h4 className="flex items-baseline justify-between px-3 pt-2.5 pb-1 text-[10px] font-semibold tracking-wider text-pill-fg/45 uppercase">
                            <span>{dayLabel(day.date)}</span>
                            {day.spent > 0 && <span className="tabular-nums">{money(day.spent)}</span>}
                        </h4>
                        {day.items.map((entry) => (
                            <EntryRow key={entry.id} entry={entry} usdRate={usdRate} open={open === entry.id} onToggle={() => setOpen(open === entry.id ? null : entry.id)} />
                        ))}
                    </section>
                ))}
                {shown.length === 0 && (
                    <p className="px-3 py-6 text-center text-[11px] text-pill-fg/45">
                        {entries.length === 0 ? "Nada apuntado en este periodo." : "Ningún movimiento con ese filtro."}
                    </p>
                )}
                {shown.length > limit && (
                    <button type="button" onClick={() => setLimit(limit + PAGE)} className="border-t border-pill-fg/5 px-3 py-2 text-[11px] text-pill-accent hover:bg-pill-fg/5">
                        Ver {Math.min(PAGE, shown.length - limit)} más ({shown.length - limit} sin mostrar)
                    </button>
                )}
            </div>
        </div>
    );
}
