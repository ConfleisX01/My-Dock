import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";
import { findPair, isCategory, isDuplicate, merchantKey, ruleFor, type CategoryId, type Entry, type EntryDraft } from "@/lib/expenses";

// Tus gastos (src/lib/expenses.ts). Solo en este equipo: ni el respaldo de la nube (cloud-backup.ts)
// ni la sincronización los suben

export interface ExpenseSettings {
    /** Apuntar solos los movimientos de los avisos de Nu y Klar */
    enabled: boolean;
    /** Tu mes empieza este día (1–28): si cobras el 15, del 15 al 14 */
    startDay: number;
    /** Pesos por dólar, para sumar lo que se pagó en dólares */
    usdRate: number;
    /** La píldora enseña lo gastado; si no, solo el icono */
    pillAmount: boolean;
    /** En la tarjeta del banco, cuánto llevas del presupuesto de esa categoría */
    cardBudget: boolean;
    /** Avisar al llegar al 80 % de un presupuesto y al pasarte */
    alerts: boolean;
}

export const DEFAULT_EXPENSE_SETTINGS: ExpenseSettings = {
    enabled: true,
    startDay: 1,
    usdRate: 18,
    pillAmount: true,
    cardBudget: true,
    alerts: true,
};

/** Presupuesto de una categoría, o «total» para todo el mes */
export type BudgetKey = CategoryId | "total";

interface ExpensesState {
    /** Del más reciente al más antiguo */
    entries: Entry[];
    /** Lo que aprendió: comercio (merchantKey) → categoría */
    rules: Record<string, CategoryId>;
    budgets: Partial<Record<BudgetKey, number>>;
    settings: ExpenseSettings;
    /** Ya se leyeron los avisos del banco que había en el historial al estrenar esto */
    imported: boolean;
    /** Avisos de presupuesto ya dados: «2026-12:food» → 80 o 100 */
    warned: Record<string, number>;
    /** Un movimiento del aviso del banco (con su pareja si es entre tus cuentas); null si ya estaba */
    record: (draft: EntryDraft) => Entry | null;
    /** Uno que apuntas tú */
    add: (draft: EntryDraft) => Entry;
    /** `learn`: la categoría nueva vale para los demás de ese comercio (y los que lleguen) */
    update: (id: string, patch: Partial<EntryDraft>, learn?: boolean) => void;
    remove: (id: string) => void;
    setBudget: (key: BudgetKey, amount: number | null) => void;
    setSettings: (patch: Partial<ExpenseSettings>) => void;
    forgetRule: (key: string) => void;
    setImported: () => void;
    setWarned: (key: string, level: number) => void;
    /** Borra los movimientos (no los presupuestos, las reglas ni los ajustes) */
    clear: () => void;
}

// Unos 5 movimientos al día son más de dos años; lo más antiguo se va primero
const MAX_ENTRIES = 4000;

/** En su sitio por fecha (lo del historial puede ser más antiguo que lo último) */
function insert(list: Entry[], entry: Entry): Entry[] {
    const i = list.findIndex((e) => e.at <= entry.at);
    const next = i === -1 ? [...list, entry] : [...list.slice(0, i), entry, ...list.slice(i)];
    return next.slice(0, MAX_ENTRIES);
}

export const useExpensesStore = create<ExpensesState>()(
    persist(
        (set, get) => ({
            entries: [],
            rules: {},
            budgets: {},
            settings: DEFAULT_EXPENSE_SETTINGS,
            imported: false,
            warned: {},
            record: (draft) => {
                const { entries } = get();
                if (isDuplicate(entries, draft)) return null;
                let entry: Entry = { ...draft, id: crypto.randomUUID() };
                let list = entries;
                const pair = findPair(entries, entry);
                if (pair) {
                    entry = { ...entry, pair: pair.id, skip: entry.skip ?? "own" };
                    list = entries.map((e) => (e.id === pair.id ? { ...e, pair: entry.id, skip: e.skip ?? "own" } : e));
                }
                set({ entries: insert(list, entry) });
                return entry;
            },
            add: (draft) => {
                const entry: Entry = { ...draft, id: crypto.randomUUID() };
                set((s) => ({ entries: insert(s.entries, entry) }));
                return entry;
            },
            update: (id, patch, learn = false) =>
                set((s) => {
                    const current = s.entries.find((e) => e.id === id);
                    if (!current) return s;
                    const changedCategory = patch.category !== undefined && patch.category !== current.category;
                    const edited: Entry = { ...current, ...patch, fixed: changedCategory ? true : current.fixed };
                    let entries = s.entries.map((e) => (e.id === id ? edited : e));
                    // La fecha cambió: a su sitio
                    if (patch.at !== undefined && patch.at !== current.at) entries = insert(entries.filter((e) => e.id !== id), edited);
                    // Lo apuntado a mano se recuerda por lo que escribiste («tacos»)
                    const key = merchantKey(current.merchant ?? current.note);
                    const category = patch.category;
                    if (!learn || !changedCategory || !key || !category) return { entries };
                    const rules = { ...s.rules, [key]: category };
                    // Los demás de ese comercio (los que no elegiste a mano) y del mismo sentido
                    entries = entries.map((e) => (e.id !== id && !e.fixed && e.flow === edited.flow && ruleFor(rules, e.merchant ?? e.note) === category ? { ...e, category } : e));
                    return { entries, rules };
                }),
            remove: (id) =>
                set((s) => {
                    const gone = s.entries.find((e) => e.id === id);
                    // Su pareja sigue sin contar (si era entre tus cuentas, lo sigue siendo), pero ya sin pareja
                    return { entries: s.entries.filter((e) => e.id !== id).map((e) => (gone?.pair && e.id === gone.pair ? { ...e, pair: undefined } : e)) };
                }),
            setBudget: (key, amount) =>
                set((s) => {
                    const budgets = { ...s.budgets };
                    if (amount === null || !(amount > 0)) delete budgets[key];
                    else budgets[key] = Math.round(amount * 100) / 100;
                    return { budgets };
                }),
            setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
            forgetRule: (key) =>
                set((s) => {
                    const rules = { ...s.rules };
                    delete rules[key];
                    return { rules };
                }),
            setImported: () => set({ imported: true }),
            // Solo los últimos (los de meses pasados ya no hacen falta)
            setWarned: (key, level) => set((s) => ({ warned: Object.fromEntries(Object.entries({ ...s.warned, [key]: level }).slice(-40)) })),
            clear: () => set({ entries: [], warned: {} }),
        }),
        {
            name: "my-dock:expenses",
            storage: dockStorage,
            version: 1,
            merge: (persisted, current) => {
                const p = (persisted ?? {}) as Partial<ExpensesState>;
                const rules = Object.fromEntries(Object.entries(p.rules ?? {}).filter(([, c]) => isCategory(c)));
                return {
                    ...current,
                    ...p,
                    entries: Array.isArray(p.entries) ? p.entries.filter((e) => e && typeof e.id === "string" && Number.isFinite(e.at) && e.amount > 0) : [],
                    rules,
                    settings: { ...DEFAULT_EXPENSE_SETTINGS, ...p.settings },
                };
            },
        },
    ),
);
