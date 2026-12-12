/**
 * Foco del sistema para la ventana del dock.
 *
 * La ventana no es focusable para no robarle el foco a la app activa. Varias partes necesitan
 * el teclado por distintos motivos y cada una "retiene" el foco con su propia clave; el dock
 * lo pide mientras haya al menos una retención y lo devuelve cuando no queda ninguna:
 *
 *   editing   → escribiendo en un campo de texto
 *   keyboard  → modo teclado (Ctrl+Alt+D): navegar por las píldoras con Tab
 *   settings  → la ventana de Configuración está abierta
 *   palette   → la paleta de comandos está abierta
 */
export type FocusReason = "editing" | "keyboard" | "settings" | "palette";

const holds = new Set<FocusReason>();
let focused = false;

function sync(force = false) {
    const want = holds.size > 0;
    if (want === focused && !force) return;
    focused = want;
    window.dockApi?.requestFocus(want);
}

export function holdFocus(reason: FocusReason, hold: boolean) {
    if (hold) holds.add(reason);
    else holds.delete(reason);
    sync();
}

export const isHolding = (reason: FocusReason) => holds.has(reason);

/** Vuelve a pedir el foco si alguien lo retiene (p. ej. al hacer clic de nuevo en el dock). */
export function reclaimFocus() {
    if (holds.size > 0) sync(true);
}

/**
 * Reenvía al backend el estado que toca ahora. Tras un atajo global la ventana ya tiene el foco
 * (lo da el proceso principal): si al final nadie lo retiene, así se devuelve a la app anterior.
 */
export function settle() {
    sync(true);
}

/**
 * Otra app tomó el foco (el backend ya volvió a hacer la ventana no focusable). Escribir y el
 * modo teclado terminan; Configuración sigue abierta y lo recupera al volver a hacer clic en ella.
 */
export function focusLost() {
    holds.delete("editing");
    holds.delete("keyboard");
    focused = false;
}

// ---------------------------------------------------------------------------
// Utilidades de navegación con teclado
// ---------------------------------------------------------------------------

const FOCUSABLE = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type=hidden])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
].join(", ");

export function focusableIn(root: Element) {
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.closest("[inert], [aria-hidden=true]") && el.getClientRects().length > 0
    );
}

/** Lo primero que enfocar al entrar en `root`: su campo principal (data-autofocus) o lo primero enfocable */
export const entryPoint = (root: Element) =>
    root.querySelector<HTMLElement>("[data-autofocus]:not([disabled])") ?? focusableIn(root)[0];

/** Enfoca mostrando el anillo de foco (aunque el foco llegue por código, no por Tab). */
export function focusVisible(el: HTMLElement | null | undefined) {
    // focusVisible es reciente en los tipos de TS, pero Chromium lo admite
    el?.focus({ focusVisible: true, preventScroll: true } as FocusOptions);
}

/** Mantiene Tab y Mayús+Tab dentro de `root` (diálogos modales). */
export function trapTab(e: KeyboardEvent, root: Element) {
    if (e.key !== "Tab") return;
    const items = focusableIn(root);
    if (items.length === 0) {
        e.preventDefault();
        return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const outside = !active || !root.contains(active);

    if (e.shiftKey && (active === first || outside)) {
        e.preventDefault();
        focusVisible(last);
    } else if (!e.shiftKey && (active === last || outside)) {
        e.preventDefault();
        focusVisible(first);
    }
}
