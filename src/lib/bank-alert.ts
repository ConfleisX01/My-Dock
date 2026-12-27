import type { BankMovement, BudgetLine } from "@/lib/bank-movements";
import { useSettingsStore } from "@/stores/settings.store";

/**
 * Muestra la tarjeta de un movimiento del banco en el centro de la pantalla (src/alert/,
 * src-tauri/src/alert.rs). false si no se puede (fuera de la app de escritorio).
 * `test`: la de la prueba de Configuración, que lo dice en la tarjeta. `budget`: lo que llevas del
 * presupuesto de su categoría (src/hooks/useExpenses.ts).
 */
export function showBankAlert(movement: BankMovement, test = false, budget?: BudgetLine): boolean {
    const api = window.dockApi?.alert;
    if (!api) return false;
    const durationMs = useSettingsStore.getState().notifications.bankCardMs;
    api.show({ ...movement, durationMs, test, budget }).catch((err) => console.error("[tarjeta del banco]", err));
    return true;
}
