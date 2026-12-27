import type { AccountId, CategoryId, Flow } from "@/lib/expenses";

// Piezas de los formularios de los gastos (no son componentes: así los archivos .tsx solo exportan componentes)

export const FIELD = "min-w-0 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 text-xs outline-none placeholder:text-pill-fg/30 focus:bg-pill-fg/10";

const two = (n: number) => String(n).padStart(2, "0");

/** «14:05», para un <input type="time"> */
export const clockTime = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** «$1,234.50», «85,5» o «120» → el monto con dos decimales; null si no es un monto válido */
export function parseAmount(text: string): number | null {
    let clean = text.replace(/[$\s]/g, "");
    // «85,5» es 85.5; «1,234.50» lleva la coma de miles
    if (/^\d+,\d{1,2}$/.test(clean)) clean = clean.replace(",", ".");
    else clean = clean.replace(/,/g, "");
    if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
    const value = Math.round(Number(clean) * 100) / 100;
    return value > 0 && value <= 10_000_000 ? value : null;
}

export const timeFormat = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });

/** Qué movimientos enseña la lista (los pone también la gráfica y las categorías) */
export interface EntryFilter {
    category: CategoryId | null;
    /** Día del periodo (0 el primero) */
    day: number | null;
    flow: Flow | null;
    account: AccountId | null;
    text: string;
}

export const NO_FILTER: EntryFilter = { category: null, day: null, flow: null, account: null, text: "" };
