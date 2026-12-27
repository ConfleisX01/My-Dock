import { useMemo } from "react";
import { Settings2, Wallet } from "lucide-react";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { CategoryIcon } from "@/components/expenses/CategoryIcon";
import { useNow } from "@/hooks/useNow";
import { budgetLevel, categoryOf, counts, dayIndex, entryTitle, money, moneyRound, periodName, periodOf, summarize } from "@/lib/expenses";
import { useExpensesStore } from "@/stores/expenses.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";

const LEVEL_COLOR = { ok: "var(--pill-accent)", near: "#f59e0b", over: "#ef4444" } as const;

/**
 * Lo gastado este mes (src/lib/expenses.ts): solo aparece si hay movimientos. Cerrada dice el total
 * (o solo el icono, si así lo elegiste); abierta, lo de hoy, el presupuesto, en qué se fue y lo último.
 */
export function ExpensesWidget() {
    const entries = useExpensesStore((s) => s.entries);
    const settings = useExpensesStore((s) => s.settings);
    const budgets = useExpensesStore((s) => s.budgets);
    const now = useNow("minute");
    const { startDay, usdRate } = settings;
    const nowMs = now.getTime();
    const period = useMemo(() => periodOf(nowMs, startDay), [nowMs, startDay]);
    const summary = useMemo(() => summarize(entries, period, usdRate), [entries, period, usdRate]);
    if (summary.count === 0) return null;

    const level = budgets.total ? budgetLevel(summary.spent, budgets.total) : "ok";
    const color = level === "ok" ? undefined : LEVEL_COLOR[level];
    const today = summary.daily[dayIndex(period, nowMs)] ?? 0;
    const month = periodName(period, startDay);
    const latest = entries.filter((e) => e.at >= period.start && e.at < period.end && counts(e)).slice(0, 4);
    const top = summary.byCategory.slice(0, 3);
    const label = `Gastos de ${month}: ${money(summary.spent)}${budgets.total ? ` de ${money(budgets.total)}` : ""}`;
    const icon = (className: string) => <Wallet className={className} style={color ? { color } : undefined} strokeWidth={2.2} />;

    return (
        <PillContainer
            id="expenses"
            settingsSection="expenses"
            label={label}
            compact={icon("w-5")}
            collapsed={
                <span className="flex items-center gap-1.5">
                    {icon("w-4")}
                    <span className="text-xs tabular-nums">{settings.pillAmount ? moneyRound(summary.spent) : "Gastos"}</span>
                </span>
            }
            expanded={
                <div className="flex w-72 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2 px-1">
                        <h3 className="flex-1 text-sm font-semibold">Gastos de {month}</h3>
                        <Button
                            isIconOnly
                            variant="ghost"
                            size="sm"
                            aria-label="Abrir tus gastos"
                            onPress={() => useScreenPanelStore.getState().open("expenses")}
                            className="size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-pill-fg"
                        >
                            <Settings2 className="size-3.5" />
                        </Button>
                    </div>

                    <div className="flex flex-col gap-1.5 px-1">
                        <div className="flex items-baseline justify-between gap-2">
                            <span className="text-2xl leading-none font-semibold">{money(summary.spent)}</span>
                            <span className="text-[11px] text-pill-fg/50">{today > 0 ? `hoy ${money(today)}` : "nada hoy"}</span>
                        </div>
                        {budgets.total ? (
                            <>
                                <span className="block h-1.5 overflow-hidden rounded-full bg-pill-fg/10">
                                    <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (summary.spent / budgets.total) * 100)}%`, background: LEVEL_COLOR[level] }} />
                                </span>
                                <span className={`text-[11px] ${level === "over" ? "text-red-500" : level === "near" ? "text-amber-500" : "text-pill-fg/50"}`}>
                                    {level === "over" ? `Te pasaste por ${money(summary.spent - budgets.total)}` : `Te quedan ${money(budgets.total - summary.spent)} de ${moneyRound(budgets.total)}`}
                                </span>
                            </>
                        ) : null}
                    </div>

                    {top.length > 0 && (
                        <ul className="flex flex-col gap-1.5 px-1">
                            {top.map((c) => (
                                <li key={c.id} className="flex items-center gap-2 text-xs">
                                    <CategoryIcon id={c.id} size="sm" />
                                    <span className="min-w-0 flex-1">
                                        <span className="flex justify-between gap-2">
                                            <span className="truncate text-pill-fg/80">{categoryOf(c.id).name}</span>
                                            <span className="shrink-0 tabular-nums">{moneyRound(c.total)}</span>
                                        </span>
                                        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-pill-fg/10">
                                            <span className="block h-full rounded-full bg-pill-accent" style={{ width: `${(c.total / summary.spent) * 100}%` }} />
                                        </span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {latest.length > 0 && (
                        <div className="flex flex-col gap-0.5 border-t border-pill-fg/8 pt-2">
                            {latest.map((e) => (
                                <div key={e.id} className="flex items-center gap-2 rounded-lg px-1 py-1 text-xs">
                                    <span className="min-w-0 flex-1 truncate text-pill-fg/75">{entryTitle(e)}</span>
                                    <span className="shrink-0 tabular-nums text-pill-fg/90">
                                        {e.flow === "out" ? "−" : "+"}
                                        {money(e.amount, e.currency)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                    <p className="px-1 text-[10px] leading-relaxed text-pill-fg/40">De tus avisos de Nu y Klar. Lo de efectivo, desde el buscador: «gasto 120 tacos»</p>
                </div>
            }
        />
    );
}
