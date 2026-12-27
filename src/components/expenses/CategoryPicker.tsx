import { createElement } from "react";
import { categoriesFor, type CategoryId, type Flow } from "@/lib/expenses";

/** Las categorías de un gasto (o de un ingreso) en pastillas; la elegida, marcada */
export function CategoryPicker({ flow, value, onChange }: { flow: Flow; value: CategoryId; onChange: (id: CategoryId) => void }) {
    return (
        <div className="flex flex-wrap gap-1" aria-label="Categoría">
            {categoriesFor(flow).map((c) => (
                <button
                    key={c.id}
                    type="button"
                    aria-pressed={value === c.id}
                    onClick={() => onChange(c.id)}
                    className="flex h-7 items-center gap-1.5 rounded-full pr-2.5 pl-1 text-[11px] text-pill-fg/65 ring-1 ring-pill-fg/10 outline-none transition-colors hover:bg-pill-fg/8 focus-visible:ring-2 focus-visible:ring-pill-accent/60 aria-pressed:bg-pill-fg/12 aria-pressed:text-pill-fg aria-pressed:ring-pill-fg/40"
                >
                    <span className="flex size-5 items-center justify-center rounded-full text-white" style={{ background: c.color }}>
                        {createElement(c.icon, { className: "size-3", strokeWidth: 2.4 })}
                    </span>
                    {c.name}
                </button>
            ))}
        </div>
    );
}
