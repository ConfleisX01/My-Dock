import { useEffect } from "react";
import { focusLost, holdFocus, isHolding, reclaimFocus } from "@/lib/focus";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// Campos que necesitan teclado; los de solo ratón (color, rango, casillas) no piden foco
const EDITABLE_SELECTOR = [
    "input:not([type=color]):not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=file])",
    "textarea",
    "[contenteditable]:not([contenteditable=false])",
].join(", ");

const isEditable = (el: EventTarget | null) => el instanceof Element && !!el.closest(EDITABLE_SELECTOR);

/**
 * Foco del teclado. La ventana del dock no es focusable para no robárselo a otras apps; se pide
 * (ver lib/focus) mientras se escribe en un campo y en el modo teclado:
 *
 *   Ctrl+Alt+D (configurable, ver useShortcuts) → el dock toma el foco y lo pone en la primera
 *   píldora; Tab recorre las píldoras, Enter/Espacio las abre y Escape las cierra. Escape sin
 *   nada abierto devuelve el foco a tu app.
 */
export function useKeyboardFocus() {
    useEffect(() => {
        // focusin cubre clics y autoFocus; mousedown, volver a un campo que ya tenía el foco del DOM
        const onFocusIn = (e: FocusEvent) => isEditable(e.target) && holdFocus("editing", true);
        const onMouseDown = (e: MouseEvent) => {
            if (isEditable(e.target)) holdFocus("editing", true);
            // La ventana pudo perder el foco por fuera (clic en otra app): si algo lo retiene
            // (escribir, Configuración abierta), se pide de nuevo
            if (!document.hasFocus()) reclaimFocus();
        };

        // Espera a que se asigne el nuevo activeElement (salto entre campos, campo desmontado)
        const onFocusOut = () => setTimeout(() => !isEditable(document.activeElement) && holdFocus("editing", false));

        // Otra app tomó el foco: el backend ya lo devolvió, solo sincroniza el estado
        const onBlur = () => focusLost();

        // Escape sin píldora abierta ni Configuración: salir del modo teclado. Las píldoras y la
        // isla marcan su propio Escape con preventDefault
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || !isHolding("keyboard")) return;
            if (useWidgetsStore.getState().activeId !== null || useScreenPanelStore.getState().isOpen) return;
            e.preventDefault();
            (document.activeElement as HTMLElement | null)?.blur();
            holdFocus("keyboard", false);
        };

        document.addEventListener("focusin", onFocusIn);
        document.addEventListener("focusout", onFocusOut);
        document.addEventListener("mousedown", onMouseDown, true);
        document.addEventListener("keydown", onKeyDown);
        window.addEventListener("blur", onBlur);

        return () => {
            document.removeEventListener("focusin", onFocusIn);
            document.removeEventListener("focusout", onFocusOut);
            document.removeEventListener("mousedown", onMouseDown, true);
            document.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("blur", onBlur);
        };
    }, []);
}
