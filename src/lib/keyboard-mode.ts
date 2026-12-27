import { dndUntilLabel, toggleDnd } from "@/lib/dnd";
import { entryPoint, focusVisible, holdFocus, isHolding, settle } from "@/lib/focus";
import { toggleTimer } from "@/lib/timer";
import { useDndStore } from "@/stores/dnd.store";
import { usePaletteStore } from "@/stores/palette.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import type { ShortcutAction } from "@/lib/shortcuts";
import type { DeckDockFunction } from "@/types/deck";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// Píldora abierta con su atajo global: su Escape devuelve el foco directamente a la app
// anterior, en vez de dejarlo en la barra del dock (ver PillContainer)
let openedByShortcut: string | null = null;

export const takeOpenedByShortcut = (id: string) => {
    const was = openedByShortcut === id;
    if (was) openedByShortcut = null;
    return was;
};

const pillElement = (id: string) => document.querySelector<HTMLElement>(`[data-pill-id="${id}"]`);

/** Ctrl+Alt+D: el foco pasa a la primera píldora (o lo devuelve, si ya estaba en el modo teclado). */
export function toggleKeyboardMode() {
    if (isHolding("keyboard")) {
        (document.activeElement as HTMLElement | null)?.blur();
        holdFocus("keyboard", false);
        return;
    }
    holdFocus("keyboard", true);
    // Con Configuración abierta, su diálogo ya gestiona el foco
    if (useScreenPanelStore.getState().isOpen) return;
    focusVisible(document.querySelector<HTMLElement>("[data-pill-id]"));
}

/** Abre o cierra la píldora `id` desde su atajo, con el foco en su contenido. */
function togglePill(id: string) {
    const { activeId, open, close } = useWidgetsStore.getState();

    if (activeId === id) {
        close(id);
        openedByShortcut = null;
        holdFocus("keyboard", false);
        settle();
        return;
    }

    // Píldora que ahora no se muestra (p. ej. música sin nada sonando): nada que abrir
    if (!pillElement(id)) {
        settle();
        return;
    }

    useScreenPanelStore.getState().close();
    holdFocus("keyboard", true);
    openedByShortcut = id;
    open(id);
    // Dos fotogramas: el primero monta el contenido, el segundo ya tiene su tamaño final
    requestAnimationFrame(() =>
        requestAnimationFrame(() => {
            const el = pillElement(id);
            if (el) focusVisible(entryPoint(el) ?? el);
        })
    );
}

function toggleSettings() {
    if (useScreenPanelStore.getState().isOpen) {
        useScreenPanelStore.getState().close(); // su efecto suelta el foco
        return;
    }
    openSettings();
}

/** Abre la configuración (sin cerrarla si ya está abierta), p. ej. desde la bandeja del sistema */
export function openSettings() {
    const panel = useScreenPanelStore.getState();
    if (panel.isOpen) return;
    useWidgetsStore.getState().close();
    panel.open(); // retiene el foco mientras está abierta
}

// El buscador retiene el foco mientras está abierto (ver components/search/SearchPanel)
function togglePalette() {
    const palette = usePaletteStore.getState();
    if (palette.isOpen) palette.close();
    else {
        useScreenPanelStore.getState().close();
        palette.open();
    }
}

// Desde otra app no se ve el dock: una confirmación breve en la isla
function toggleDndFromShortcut() {
    toggleDnd();
    settle(); // no necesita el teclado: el foco vuelve a la app de antes
    showDndToast();
}

function showDndToast() {
    const { active, until } = useDndStore.getState();
    if (!active) return; // al desactivarlo ya aparece el resumen (si hubo avisos)
    useToastStore.getState().show({
        id: `dnd-on-${Date.now()}`,
        variant: "info",
        title: "No molestar activado",
        source: "No molestar",
        message: `Sin avisos ${dndUntilLabel(until)}`,
        receivedAt: Date.now(),
        origin: "local",
    });
    useWidgetsStore.getState().open(TOAST_ID);
}

/**
 * Un botón del teléfono pidió una función de la UI (src-tauri/src/deck.rs). El dock no tomó el
 * foco, así que tampoco hay que devolverlo
 */
export function runDeckAction(action: DeckDockFunction) {
    if (action === "dnd") {
        toggleDnd();
        showDndToast();
    } else if (action === "timer") toggleTimer();
}

export function runShortcut(action: ShortcutAction) {
    if (action === "keyboard") toggleKeyboardMode();
    else if (action === "palette") togglePalette();
    else if (action === "dnd") toggleDndFromShortcut();
    else if (action === "timer") {
        toggleTimer(); // se ve en la isla fija: no hace falta más
        settle();
    }
    else if (action === "settings") toggleSettings();
    else togglePill(action);
}
