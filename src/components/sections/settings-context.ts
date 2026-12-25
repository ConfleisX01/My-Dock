import { createContext } from "react";

/**
 * Hueco de la cabecera de Configuración para los botones de la página (Restablecer, Probar…):
 * el título y la descripción los pone el panel, y cada página aporta solo sus acciones.
 */
export const PageActionsSlot = createContext<HTMLElement | null>(null);

/**
 * Si la página aún no la habías visto desde que se reorganizó Configuración: entonces los ajustes
 * que vinieron de otra sección dicen de dónde («Antes en Widgets»).
 */
export const MovedHints = createContext(false);
