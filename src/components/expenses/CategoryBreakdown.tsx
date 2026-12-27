import { AlertTriangle } from "lucide-react";
import { budgetLevel, categoryOf, money, moneyRound, type CategoryId, type CategoryTotal } from "@/lib/expenses";
import type { BudgetKey } from "@/stores/expenses.store";
import { CategoryIcon } from "./CategoryIcon";

// En qué se fue: una fila por categoría, de más a menos. Con presupuesto, la barra es lo que llevas
// de él (ámbar desde el 80 %, rojo al pasarte, y lo dice el texto); sin él, su parte del total

const LEVEL_COLOR = { ok: "var(--pill-accent)", near: "#f59e0b", over: "#ef4444" } as const;

export function CategoryBreakdown({ totals, spent, budgets, selected, onSelect }: {
    totals: CategoryTotal[];
    spent: number;
    budgets: Partial<Record<BudgetKey, number>>;
    selected: CategoryId | null;
    onSelect: (id: CategoryId | null) => void;
}) {
    // Las que tienen presupuesto salen aunque aún no hayas gastado en ellas
    const rows = [
        ...totals,
        ...(Object.keys(budgets) as BudgetKey[])
            .filter((k): k is CategoryId => k !== "total" && !totals.some((t) => t.id === k))
            .map((id) => ({ id, total: 0, count: 0 })),
    ];
    if (rows.length === 0) return null;

    return (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-1">
            {rows.map((row) => {
                const category = categoryOf(row.id);
                const limit = budgets[row.id];
                const level = limit ? budgetLevel(row.total, limit) : "ok";
                const share = limit ? Math.min(1, row.total / limit) : spent > 0 ? row.total / spent : 0;
                const isSelected = selected === row.id;
                const note = limit
                    ? level === "over"
                        ? `${money(row.total - limit)} de más`
                        : `${Math.floor((row.total / limit) * 100)}% de ${moneyRound(limit)}`
                    : `${Math.round(share * 100)}% del total`;
                return (
                    <li key={row.id}>
                        <button
                            type="button"
                            onClick={() => onSelect(isSelected ? null : row.id)}
                            aria-pressed={isSelected}
                            aria-label={`${category.name}: ${money(row.total)}, ${note}`}
                            className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left outline-none transition-colors hover:bg-pill-fg/5 focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                                isSelected ? "bg-pill-fg/8" : ""
                            } ${selected && !isSelected ? "opacity-55" : ""}`}
                        >
                            <CategoryIcon id={row.id} />
                            <span className="min-w-0 flex-1">
                                <span className="flex items-baseline justify-between gap-2 text-xs">
                                    <span className="truncate text-pill-fg/85">{category.name}</span>
                                    <span className="shrink-0 font-semibold tabular-nums">{money(row.total)}</span>
                                </span>
                                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-pill-fg/8">
                                    <span className="block h-full rounded-full" style={{ width: `${Math.max(share > 0 ? 2 : 0, share * 100)}%`, background: LEVEL_COLOR[level] }} />
                                </span>
                                <span className={`mt-0.5 flex items-center gap-1 text-[10px] ${level === "over" ? "text-red-500" : level === "near" ? "text-amber-500" : "text-pill-fg/45"}`}>
                                    {level !== "ok" && <AlertTriangle className="size-2.5" />}
                                    {level === "over" ? `Te pasaste: ${note}` : note}
                                </span>
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}
