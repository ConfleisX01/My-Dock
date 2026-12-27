import { createElement } from "react";
import { categoryOf, type CategoryId } from "@/lib/expenses";

/** El icono de la categoría, en blanco sobre su color (el nombre va siempre al lado) */
export function CategoryIcon({ id, size = "md" }: { id: CategoryId; size?: "sm" | "md" }) {
    const category = categoryOf(id);
    const box = size === "sm" ? "size-6 rounded-lg" : "size-8 rounded-[10px]";
    return (
        <span className={`flex shrink-0 items-center justify-center text-white ${box}`} style={{ background: category.color }} aria-hidden>
            {createElement(category.icon, { className: size === "sm" ? "size-3.5" : "size-4", strokeWidth: 2.2 })}
        </span>
    );
}
