import { useEffect } from "react";
import { parseBankMovement, type BankMovement, type BudgetLine } from "@/lib/bank-movements";
import {
    EXPENSES_SOURCE, NEAR_SHARE, categoryOf, entryFromMovement, money, periodName, periodOf, summarize, toCsv, type CategoryId, type Entry, type QuickEntry,
} from "@/lib/expenses";
import { useExpensesStore } from "@/stores/expenses.store";
import { useNotificationStore } from "@/stores/notification.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { DockNotification } from "@/types/notification";

// El aviso del presupuesto sale un momento después de la tarjeta del banco (y fuera del aviso que
// lo provocó: añadir uno mientras se atiende otro se saltaría el anuncio)
const WARN_DELAY_MS = 1500;

/** La hora del movimiento: la de envío si llegó tarde por la nube */
const timeOf = (movement: BankMovement, notification: Pick<DockNotification, "sentAt">) =>
    notification.sentAt && notification.sentAt < movement.receivedAt ? notification.sentAt : movement.receivedAt;

/**
 * Un aviso de Nu o Klar: lo apunta en tus gastos (aunque el banco esté en silencio). Devuelve lo
 * que la tarjeta del banco dice del presupuesto de su categoría, si tiene.
 */
export function noteExpense(movement: BankMovement, notification: Pick<DockNotification, "id" | "sentAt">): BudgetLine | undefined {
    const store = useExpensesStore.getState();
    if (!store.settings.enabled) return undefined;
    const draft = entryFromMovement({ ...movement, receivedAt: timeOf(movement, notification) }, store.rules, notification.id);
    const entry = draft ? store.record(draft) : null;
    return entry ? checkBudget(entry) : undefined;
}

/** Un aviso que entra al historial sin anunciarse (el de la nube de hace más de 12 h): también es un movimiento */
export function noteLateExpense(notification: DockNotification) {
    const movement = parseBankMovement(notification);
    if (movement) noteExpense(movement, notification);
}

function announce(title: string, message: string, over: boolean) {
    const notification: DockNotification = {
        id: `expenses-${Date.now()}`,
        variant: over ? "warning" : "info",
        title,
        source: EXPENSES_SOURCE,
        message,
        receivedAt: Date.now(),
        origin: "local",
    };
    const store = useNotificationStore.getState();
    store.recordApp(notification); // para que salga en las reglas por app
    store.addNotification(notification);
}

/**
 * Tras apuntar un gasto de este mes: avisa (una vez) si llegaste al 80 % de un presupuesto o te
 * pasaste, y devuelve lo que lleva su categoría para la tarjeta del banco.
 */
export function checkBudget(entry: Entry): BudgetLine | undefined {
    const { entries, budgets, settings, warned, setWarned } = useExpensesStore.getState();
    if (entry.flow !== "out" || entry.skip !== null) return undefined;
    const period = periodOf(Date.now(), settings.startDay);
    if (entry.at < period.start || entry.at >= period.end) return undefined;
    const summary = summarize(entries, period, settings.usdRate);
    const category = categoryOf(entry.category);
    const inCategory = summary.byCategory.find((c) => c.id === entry.category)?.total ?? 0;
    const when = periodName(period, settings.startDay);

    if (settings.alerts) {
        const checks = [
            { key: entry.category, of: `de ${category.name}`, spent: inCategory, limit: budgets[entry.category] },
            { key: "total", of: settings.startDay === 1 ? "del mes" : "del periodo", spent: summary.spent, limit: budgets.total },
        ];
        for (const check of checks) {
            if (!check.limit) continue;
            const level = check.spent > check.limit ? 100 : check.spent >= check.limit * NEAR_SHARE ? 80 : 0;
            const key = `${period.key}:${check.key}`;
            if (level === 0 || (warned[key] ?? 0) >= level) continue;
            setWarned(key, level);
            const { of, spent, limit } = check;
            const over = level === 100;
            const title = over ? `Te pasaste del presupuesto ${of}` : `Llevas el ${Math.floor((spent / limit) * 100)}% del presupuesto ${of}`;
            const message = over
                ? `${money(spent)} de ${money(limit)} en ${when}: ${money(spent - limit)} de más`
                : `${money(spent)} de ${money(limit)} en ${when}: te quedan ${money(limit - spent)}`;
            setTimeout(() => announce(title, message, over), WARN_DELAY_MS);
        }
    }

    if (!settings.cardBudget) return undefined;
    const limit = budgets[entry.category];
    if (limit) return { name: category.name, spent: inCategory, limit };
    if (budgets.total) return { name: `Todo ${when}`, spent: summary.spent, limit: budgets.total };
    return undefined;
}

/** Apuntado desde el buscador («gasto 120 tacos»): en efectivo y ahora. La isla lo confirma */
export function addQuickExpense(quick: QuickEntry, category: CategoryId): Entry {
    const entry = useExpensesStore.getState().add({
        at: Date.now(),
        amount: quick.amount,
        currency: "MXN",
        flow: quick.flow,
        kind: null,
        account: "cash",
        merchant: null,
        note: quick.note,
        category,
        skip: null,
        detail: null,
        text: null,
        source: null,
    });
    checkBudget(entry);
    useToastStore.getState().show({
        id: `expenses-added-${entry.id}`,
        variant: "success",
        title: quick.flow === "out" ? "Gasto apuntado" : "Ingreso apuntado",
        source: EXPENSES_SOURCE,
        message: `${money(quick.amount)} en ${categoryOf(category).name}${quick.note ? ` · ${quick.note}` : ""}`,
        receivedAt: Date.now(),
        origin: "local",
    });
    useWidgetsStore.getState().open(TOAST_ID);
    return entry;
}

/** Guarda los movimientos en CSV (Windows pregunta dónde). La ruta, o null si cancelaste */
export async function exportExpenses(entries: Entry[], name: string): Promise<string | null> {
    const csv = toCsv(entries, useExpensesStore.getState().settings.usdRate);
    const api = window.dockApi?.expenses;
    if (api) return api.saveCsv(name, csv);
    // Fuera de la app (la vista previa en el navegador): una descarga
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return `${name}.csv`;
}

/**
 * Al estrenar los gastos se apuntan los avisos de Nu y Klar que ya había en el historial (una sola
 * vez: si después borras uno, no vuelve). Los que llegan después los apunta useIncomingNotifications.
 */
export function useExpenses() {
    useEffect(() => {
        const store = useExpensesStore.getState();
        if (store.imported) return;
        if (store.settings.enabled) {
            // Del más antiguo al más reciente, para que las parejas se encuentren en orden
            for (const n of [...useNotificationStore.getState().notifications].reverse()) {
                const movement = parseBankMovement(n);
                if (!movement || useExpensesStore.getState().entries.some((e) => e.source === n.id)) continue;
                const draft = entryFromMovement({ ...movement, receivedAt: timeOf(movement, n) }, store.rules, n.id);
                if (draft) useExpensesStore.getState().record(draft);
            }
        }
        store.setImported();
    }, []);
}
