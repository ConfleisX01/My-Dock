import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Button } from "@heroui/react";
import { CategoryBreakdown } from "@/components/expenses/CategoryBreakdown";
import { EntryForm } from "@/components/expenses/EntryForm";
import { EntryList } from "@/components/expenses/EntryList";
import { BudgetsGroup, DataGroup, OptionsGroup, RulesGroup } from "@/components/expenses/ExpenseSettings";
import { NO_FILTER, type EntryFilter } from "@/components/expenses/fields";
import { SpendingChart } from "@/components/expenses/SpendingChart";
import { useNow } from "@/hooks/useNow";
import { budgetLevel, dayIndex, money, moneyRound, periodLabel, periodName, periodOf, shiftPeriod, summarize, type Period } from "@/lib/expenses";
import { useExpensesStore } from "@/stores/expenses.store";
import { PageActions } from "./SettingsControls";

// Gastos: lo del mes (o de tu periodo) con Nu, Klar y en efectivo. Arriba el mes y sus cifras; luego
// lo gastado por día, en qué se fue y los movimientos; al final los presupuestos y los ajustes

const LEVEL_COLOR = { ok: "var(--pill-accent)", near: "#f59e0b", over: "#ef4444" } as const;
// Más gasto que el mes anterior es peor (rosa); menos, mejor (verde); el texto y la flecha lo dicen
const tone = (good: boolean) => `color-mix(in srgb, ${good ? "#10b981" : "#f43f5e"} 70%, var(--pill-fg))`;

function StatTile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-pill-fg/5 px-3.5 py-3">
            <span className="text-[11px] text-pill-fg/50">{label}</span>
            <span className="truncate text-[22px] leading-tight font-semibold">{value}</span>
            {children}
        </div>
    );
}

/** Lo gastado contra el mismo punto del periodo anterior */
function Delta({ now, before, name, partial }: { now: number; before: number; name: string; partial: boolean }) {
    if (before <= 0) return <span className="text-[11px] text-pill-fg/45">Sin gastos en {name} para comparar</span>;
    const change = (now - before) / before;
    if (Math.abs(change) < 0.005) return <span className="text-[11px] text-pill-fg/45">Igual que en {name}</span>;
    const more = change > 0;
    const Icon = more ? TrendingUp : TrendingDown;
    return (
        <span className="flex items-start gap-1 text-[11px] leading-snug" style={{ color: tone(!more) }}>
            <Icon className="mt-0.5 size-3 shrink-0" />
            <span className="text-pretty">
                {Math.round(Math.abs(change) * 100)}% {more ? "más" : "menos"} que en {name}
                {partial ? " a estas alturas" : ""}
            </span>
        </span>
    );
}

function Meter({ spent, limit }: { spent: number; limit: number }) {
    const level = budgetLevel(spent, limit);
    return (
        <div className="mt-1 flex flex-col gap-1">
            <span className="block h-1.5 overflow-hidden rounded-full bg-pill-fg/8">
                <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (spent / limit) * 100)}%`, background: LEVEL_COLOR[level] }} />
            </span>
            <span className={`text-[10px] ${level === "over" ? "text-red-500" : level === "near" ? "text-amber-500" : "text-pill-fg/45"}`}>
                {level === "over" ? `Te pasaste por ${money(spent - limit)}` : `Te quedan ${money(limit - spent)} de ${moneyRound(limit)}`}
            </span>
        </div>
    );
}

export function ExpensesSection() {
    const entries = useExpensesStore((s) => s.entries);
    const settings = useExpensesStore((s) => s.settings);
    const budgets = useExpensesStore((s) => s.budgets);
    const now = useNow("minute");
    // 0: este mes; -1: el anterior…
    const [offset, setOffset] = useState(0);
    const [filter, setFilter] = useState<EntryFilter>(NO_FILTER);
    const [adding, setAdding] = useState(false);
    const { startDay, usdRate } = settings;

    const nowMs = now.getTime();
    const period = useMemo(() => {
        let p: Period = periodOf(nowMs, startDay);
        for (let i = 0; i > offset; i--) p = shiftPeriod(p, startDay, -1);
        return p;
    }, [nowMs, startDay, offset]);
    const current = offset === 0;
    const previousPeriod = useMemo(() => shiftPeriod(period, startDay, -1), [period, startDay]);

    const summary = useMemo(() => summarize(entries, period, usdRate), [entries, period, usdRate]);
    // El mes anterior hasta el mismo punto (si este va a medias), para que la comparación sea justa
    const previous = useMemo(
        () => summarize(entries, previousPeriod, usdRate, current ? previousPeriod.start + (nowMs - period.start) : Infinity),
        [entries, previousPeriod, usdRate, current, nowMs, period.start],
    );
    const periodEntries = useMemo(() => entries.filter((e) => e.at >= period.start && e.at < period.end), [entries, period]);
    const spentBy = useMemo(() => new Map(summary.byCategory.map((c) => [c.id, c.total])), [summary]);

    const today = current ? dayIndex(period, nowMs) : null;
    const elapsedDays = today !== null ? today + 1 : period.days;
    const label = periodLabel(period, startDay);
    const previousName = startDay === 1 ? periodName(previousPeriod) : "el periodo anterior";
    const balance = summary.income - summary.spent;
    // A este ritmo: lo que llevas por día, por los días que tiene el mes
    const projection = current && elapsedDays >= 3 && summary.spent > 0 ? (summary.spent / elapsedDays) * period.days : null;
    const reference = budgets.total
        ? { label: "Ritmo del presupuesto", value: budgets.total / period.days }
        : summary.spent > 0
          ? { label: "Tu promedio", value: summary.spent / elapsedDays }
          : null;

    const go = (dir: -1 | 1) => {
        setOffset((o) => Math.min(0, o + dir));
        setFilter(NO_FILTER);
    };
    const backToToday = () => {
        setOffset(0);
        setFilter(NO_FILTER);
    };
    const onFilter = (patch: Partial<EntryFilter>) => setFilter((f) => ({ ...f, ...patch }));
    const startAdding = () => {
        setOffset(0);
        setAdding(true);
    };

    return (
        <div className="flex flex-col gap-6">
            <PageActions>
                <Button size="sm" variant="ghost" onPress={startAdding} className="h-7 gap-1 px-2.5 text-xs text-pill-accent hover:text-pill-accent">
                    <Plus className="size-3.5" />
                    Apuntar un gasto
                </Button>
            </PageActions>

            {/* El periodo: lo primero, porque todo lo de abajo es de él */}
            <div className="-mb-2 flex items-center gap-2">
                <Button isIconOnly size="sm" variant="ghost" aria-label="El periodo anterior" onPress={() => go(-1)} className="size-7 min-w-0 rounded-full text-pill-fg/60">
                    <ChevronLeft className="size-4" />
                </Button>
                <h3 className="min-w-36 text-center text-sm font-semibold">{label}</h3>
                <Button isIconOnly size="sm" variant="ghost" aria-label="El periodo siguiente" isDisabled={current} onPress={() => go(1)} className="size-7 min-w-0 rounded-full text-pill-fg/60">
                    <ChevronRight className="size-4" />
                </Button>
                {!current && (
                    <button type="button" onClick={backToToday} className="text-[11px] font-medium text-pill-accent hover:underline">
                        Volver a hoy
                    </button>
                )}
                <span className="flex-1" />
                {today !== null && summary.daily[today] > 0 && <span className="text-[11px] text-pill-fg/50">Hoy llevas {money(summary.daily[today])}</span>}
            </div>

            <div className="grid grid-cols-3 gap-2">
                <StatTile label="Gastado" value={money(summary.spent)}>
                    <Delta now={summary.spent} before={previous.spent} name={previousName} partial={current} />
                    {budgets.total ? <Meter spent={summary.spent} limit={budgets.total} /> : null}
                    {projection !== null && !budgets.total && <span className="text-[10px] text-pill-fg/45">A este ritmo, {moneyRound(projection)} al final</span>}
                </StatTile>
                <StatTile label="Ingresos" value={money(summary.income)}>
                    <span className="truncate text-[11px] text-pill-fg/45">
                        {summary.incomeByCategory.length > 0
                            ? summary.incomeByCategory.map((c) => `${c.count} ${c.id === "income" ? (c.count === 1 ? "depósito" : "depósitos") : c.id === "refund" ? (c.count === 1 ? "reembolso" : "reembolsos") : c.count === 1 ? "rendimiento" : "rendimientos"}`).join(" · ")
                            : "Nada todavía"}
                    </span>
                </StatTile>
                <StatTile label="Balance" value={`${balance < 0 ? "−" : ""}${money(Math.abs(balance))}`}>
                    <span className={`truncate text-[11px] ${summary.income > 0 ? "" : "text-pill-fg/45"}`} style={summary.income > 0 ? { color: tone(balance >= 0) } : undefined}>
                        {summary.income <= 0
                            ? "Lo que entró menos lo gastado"
                            : balance >= 0
                              ? `Guardaste el ${Math.round((balance / summary.income) * 100)}% de lo que entró`
                              : `Gastaste ${money(-balance)} más de lo que entró`}
                    </span>
                </StatTile>
            </div>

            {entries.length === 0 && !adding ? (
                <div className="flex flex-col items-center gap-2 rounded-xl bg-pill-fg/5 px-6 py-8 text-center">
                    <Wallet className="size-5 text-pill-fg/50" />
                    <p className="max-w-md text-xs leading-relaxed text-pill-fg/60">
                        Tus gastos se apuntan solos cuando llega un aviso de Nu o Klar desde tu teléfono (en la app del dock, «Reenviar mis notificaciones»).
                        Lo de efectivo apúntalo aquí o desde el buscador: «gasto 120 tacos».
                    </p>
                    <Button size="sm" onPress={startAdding} className="mt-1 h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                        <Plus className="size-3.5" />
                        Apuntar un gasto
                    </Button>
                </div>
            ) : (
                <>
                    {summary.spent > 0 && (
                        <section className="flex flex-col gap-2">
                            <h3 className="px-1 text-[10px] font-semibold tracking-wider text-pill-fg/50 uppercase">Lo gastado cada día</h3>
                            <div className="rounded-xl bg-pill-fg/5 px-2 pt-3 pb-1">
                                <SpendingChart
                                    period={period}
                                    daily={summary.daily}
                                    dailyCount={summary.dailyCount}
                                    today={today}
                                    reference={reference}
                                    selected={filter.day}
                                    onSelect={(day) => onFilter({ day })}
                                />
                            </div>
                        </section>
                    )}

                    {(summary.byCategory.length > 0 || Object.keys(budgets).some((k) => k !== "total")) && (
                        <section className="flex flex-col gap-2">
                            <h3 className="px-1 text-[10px] font-semibold tracking-wider text-pill-fg/50 uppercase">En qué se fue</h3>
                            <div className="rounded-xl bg-pill-fg/5 p-1.5">
                                <CategoryBreakdown totals={summary.byCategory} spent={summary.spent} budgets={budgets} selected={filter.category} onSelect={(category) => onFilter({ category })} />
                            </div>
                        </section>
                    )}

                    <section className="flex flex-col gap-2">
                        <div className="flex items-center justify-between px-1">
                            <h3 className="text-[10px] font-semibold tracking-wider text-pill-fg/50 uppercase">Movimientos</h3>
                            {!adding && (
                                <button type="button" onClick={startAdding} className="flex items-center gap-1 text-[10px] font-medium text-pill-accent hover:underline">
                                    <Plus className="size-3" /> Apuntar
                                </button>
                            )}
                        </div>
                        <EntryList
                            entries={periodEntries}
                            period={period}
                            filter={filter}
                            onFilter={onFilter}
                            usdRate={usdRate}
                            header={adding ? <EntryForm onDone={() => setAdding(false)} /> : null}
                        />
                    </section>
                </>
            )}

            <BudgetsGroup spent={spentBy} />
            <OptionsGroup />
            <RulesGroup />
            <DataGroup periodEntries={periodEntries} label={label} />
        </div>
    );
}
