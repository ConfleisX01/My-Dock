import { holdFocus, settle } from "@/lib/focus";
import { useWidgetsStore } from "@/stores/widgets.store";

/**
 * Pega un elemento del historial en la app que estabas usando. Al hacer clic en el dock la app
 * no pierde el foco (la ventana no es focusable), pero si el dock lo tenía (buscando, modo
 * teclado), primero se devuelve y se espera un momento a que la app lo recupere.
 */
export async function pasteClip(id: string) {
    const dockFocused = document.hasFocus();
    (document.activeElement as HTMLElement | null)?.blur();
    holdFocus("editing", false);
    holdFocus("keyboard", false);
    settle();
    useWidgetsStore.getState().close("clipboard");
    await window.dockApi?.clipboard?.paste(id, dockFocused ? 150 : 0);
}

// Para buscar sin distinguir mayúsculas ni tildes ("cancion" encuentra "Canción")
export const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
