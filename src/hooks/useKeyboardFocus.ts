import { useEffect } from "react";

// Campos que necesitan teclado; los de solo ratón (color, rango, casillas) no piden foco
const EDITABLE_SELECTOR = [
    "input:not([type=color]):not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=file])",
    "textarea",
    "[contenteditable]:not([contenteditable=false])",
].join(", ");

const isEditable = (el: EventTarget | null) => el instanceof Element && !!el.closest(EDITABLE_SELECTOR);

// La ventana del dock no es focusable para no robar el foco a otras apps.
// Mientras un campo de texto está activo se le pide el foco a Electron y luego se libera.
export function useKeyboardFocus() {
    useEffect(() => {
        let focused = false;

        const request = (value: boolean) => {
            if (value === focused) return;
            focused = value;
            window.dockApi?.requestFocus(value);
        };

        // focusin cubre clics y autoFocus; mousedown, volver a un campo que ya tenía el foco del DOM
        const onFocusIn = (e: FocusEvent) => isEditable(e.target) && request(true);
        const onMouseDown = (e: MouseEvent) => {
            if (isEditable(e.target)) {
                focused = false; // la ventana pudo perder el foco por fuera: pídelo de nuevo
                request(true);
            }
        };

        // Espera a que se asigne el nuevo activeElement (salto entre campos, campo desmontado)
        const onFocusOut = () => setTimeout(() => !isEditable(document.activeElement) && request(false));

        // Otra app tomó el foco: Electron ya lo devolvió, solo sincroniza el estado
        const onBlur = () => {
            focused = false;
        };

        document.addEventListener("focusin", onFocusIn);
        document.addEventListener("focusout", onFocusOut);
        document.addEventListener("mousedown", onMouseDown, true);
        window.addEventListener("blur", onBlur);

        return () => {
            document.removeEventListener("focusin", onFocusIn);
            document.removeEventListener("focusout", onFocusOut);
            document.removeEventListener("mousedown", onMouseDown, true);
            window.removeEventListener("blur", onBlur);
        };
    }, []);
}
