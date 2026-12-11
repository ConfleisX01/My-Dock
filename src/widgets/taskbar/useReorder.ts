import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const DRAG_THRESHOLD_PX = 6; // menos que esto es un clic, no un arrastre
const SUPPRESS_CLICK_MS = 250; // el clic que llega al soltar no debe abrir la app

let lastDragEnd = 0;

/** Si acaba de terminar un arrastre: el clic de soltar no cuenta como pulsación */
export const justDragged = () => performance.now() - lastDragEnd < SUPPRESS_CLICK_MS;

/**
 * Arrastrar para reordenar los iconos de la barra. Mientras se arrastra, `order` es el orden
 * provisional (los vecinos se apartan); al soltar se llama a `onCommit` con el definitivo.
 * Escucha en `window` (fase de captura): el botón de HeroUI corta la propagación del puntero.
 */
export function useReorder(keys: string[], vertical: boolean, onCommit: (keys: string[]) => void) {
    const [drag, setDrag] = useState<{ key: string; order: string[] } | null>(null);
    const nodes = useRef(new Map<string, HTMLElement>());

    // Orden provisional sin las que se cerraron a medio arrastre; las nuevas, al final
    const order = drag ? [...drag.order.filter((k) => keys.includes(k)), ...keys.filter((k) => !drag.order.includes(k))] : keys;

    const register = useCallback(
        (key: string) => (node: HTMLElement | null) => {
            if (node) nodes.current.set(key, node);
            else nodes.current.delete(key);
        },
        []
    );

    const start = (key: string) => (e: ReactPointerEvent) => {
        if (e.button !== 0 || keys.length < 2) return;
        if ((e.target as Element).closest("[data-no-drag]")) return; // menús del icono
        const along = (ev: { clientX: number; clientY: number }) => (vertical ? ev.clientY : ev.clientX);
        const origin = along(e);
        let current: string[] | null = null;

        const move = (ev: PointerEvent) => {
            const pos = along(ev);
            if (!current && Math.abs(pos - origin) < DRAG_THRESHOLD_PX) return;
            // Hueco: delante de las que tienen su centro después del cursor
            const others = (current ?? keys).filter((k) => k !== key);
            let index = 0;
            for (const k of others) {
                const box = nodes.current.get(k)?.getBoundingClientRect();
                if (box && pos > (vertical ? box.top + box.height / 2 : box.left + box.width / 2)) index++;
            }
            const next = [...others.slice(0, index), key, ...others.slice(index)];
            if (current && next.join("\n") === current.join("\n")) return;
            current = next;
            setDrag({ key, order: next });
        };

        const end = (ev: PointerEvent) => {
            window.removeEventListener("pointermove", move, true);
            window.removeEventListener("pointerup", end, true);
            window.removeEventListener("pointercancel", end, true);
            if (current) {
                lastDragEnd = performance.now();
                if (ev.type === "pointerup" && current.join("\n") !== keys.join("\n")) onCommit(current);
            }
            setDrag(null);
        };

        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
    };

    return { order, dragging: drag?.key ?? null, register, start };
}
