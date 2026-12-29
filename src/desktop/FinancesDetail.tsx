import { createElement } from "react";
import { Wallet } from "lucide-react";
import { toneBorder, toneWash, type FinanceView } from "@/lib/desktop-widgets";
import { categoryOf, type BudgetLevel } from "@/lib/expenses";

const BUDGET_BAR: Record<BudgetLevel, string> = { ok: "#a5b4fc", near: "#fcd34d", over: "#fca5a5" };

/** El detalle de finanzas (el «DetalleFinanzas» del artefacto): el mes, los próximos cobros, los presupuestos y lo último */
export function FinancesDetail({ id, view }: { id: string; view: FinanceView }) {
    const { tone } = view;
    return (
        <section id={id} data-interactive className="dw-glass dw-panel dw-pop" aria-label={`Finanzas de ${view.month}`}>
            <header className="dw-head">
                <span className="dw-head-icon">
                    <Wallet size={17} strokeWidth={2} aria-hidden />
                </span>
                <h2>Finanzas de {view.month}</h2>
                <span className="dw-chip">{view.chip}</span>
            </header>

            <article className="dw-money" style={{ background: toneWash(tone, 40, 30), borderColor: toneBorder(tone) }}>
                <div className="dw-money-top">
                    <span>{view.spent}</span>
                    <span>{view.today}</span>
                </div>
                {view.budget && (
                    <>
                        <div className="dw-money-bar" aria-hidden>
                            <span style={{ width: `${Math.min(100, view.budget.pct)}%`, background: tone.bar }} />
                        </div>
                        <div className="dw-money-left">
                            <span>{view.budget.text}</span>
                            <span style={{ color: tone.soft }}>{view.budget.pct} %</span>
                        </div>
                    </>
                )}
                <div className="dw-days" role="img" aria-label={`Gasto por día de ${view.month}`}>
                    {view.days.map((day, i) => (
                        <span
                            key={i}
                            title={day.title}
                            style={{
                                height: day.height,
                                background: day.when === "today" ? "#ffffff" : day.when === "future" ? "rgba(255,255,255,.12)" : `color-mix(in srgb, ${tone.soft} 55%, transparent)`,
                            }}
                        />
                    ))}
                </div>
                <div className="dw-axis">
                    <span>{view.axis.first}</span>
                    <span>{view.axis.middle}</span>
                    <span>{view.axis.last}</span>
                </div>
            </article>

            {view.chargesNote && (
                <div className="dw-block">
                    <div className="dw-caption">Próximos cobros</div>
                    {view.charges.map((c) => (
                        <div key={c.id} className="dw-line">
                            <span className="dw-avatar" style={{ background: c.color }} aria-hidden>
                                {c.letter}
                            </span>
                            <span className="dw-two">
                                <span>{c.name}</span>
                                <span style={c.changed ? { color: "#fdba74" } : undefined}>{c.note}</span>
                            </span>
                            <span className="dw-amount">
                                <span>{c.amount}</span>
                                <span>{c.when}</span>
                            </span>
                        </div>
                    ))}
                    <div className="dw-note">{view.chargesNote}</div>
                </div>
            )}

            {view.budgets.length > 0 && (
                <div className="dw-block dw-sep">
                    <div className="dw-caption">Presupuestos</div>
                    {view.budgets.map((b) => {
                        const category = categoryOf(b.id);
                        const bar = BUDGET_BAR[b.level];
                        return (
                            <div key={b.id} className="dw-line">
                                <span className="dw-cat" style={{ background: category.color }} aria-hidden>
                                    {createElement(category.icon, { size: 15, strokeWidth: 2, color: "#ffffff" })}
                                </span>
                                <div className="dw-budget">
                                    <div className="dw-budget-top">
                                        <span>
                                            {b.name} · {b.pct} %
                                        </span>
                                        <span>{b.amount}</span>
                                    </div>
                                    <div className="dw-bar" aria-hidden>
                                        <span style={{ width: `${Math.min(100, b.pct)}%`, background: bar }} />
                                    </div>
                                    {b.note && (
                                        <div className="dw-budget-note" style={{ color: bar }}>
                                            {b.note}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {view.moves.length > 0 && (
                <ul className="dw-moves" aria-label="Últimos movimientos">
                    {view.moves.map((m) => (
                        <li key={m.id}>
                            <span style={{ background: m.dot }} aria-hidden />
                            <span>{m.title}</span>
                            <span style={{ color: m.flow === "in" ? "#86efac" : "rgba(255,255,255,.92)" }}>{m.amount}</span>
                        </li>
                    ))}
                </ul>
            )}

            <footer className="dw-foot">
                <span className="dw-dot dw-live" />
                <span>De tus avisos de Nu y Klar</span>
                <span>{view.updated ?? "Sin movimientos"}</span>
            </footer>
        </section>
    );
}
