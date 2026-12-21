import type { BankMovement } from "@/lib/bank-movements";
import { useSettingsStore } from "@/stores/settings.store";

/**
 * Muestra la tarjeta de un movimiento del banco en el centro de la pantalla (src/alert/,
 * src-tauri/src/alert.rs). false si no se puede (fuera de la app de escritorio).
 * `test`: la de la prueba de Configuración, que lo dice en la tarjeta.
 */
export function showBankAlert(movement: BankMovement, test = false): boolean {
    const api = window.dockApi?.alert;
    if (!api) return false;
    const durationMs = useSettingsStore.getState().notifications.bankCardMs;
    api.show({ ...movement, durationMs, test }).catch((err) => console.error("[tarjeta del banco]", err));
    return true;
}
