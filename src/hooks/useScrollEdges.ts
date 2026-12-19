import { useEffect, useState, type CSSProperties } from "react";

export interface ScrollEdges {
    top: boolean; // queda contenido por encima
    bottom: boolean; // queda contenido por debajo
}

const NONE: ScrollEdges = { top: false, bottom: false };

/**
 * ¿Hay contenido oculto arriba o abajo de una zona con scroll? Devuelve un ref de función (la zona
 * puede montarse más tarde, p. ej. una lista que solo existe cuando tiene elementos) y los bordes.
 * Se recalcula al desplazar, al cambiar de tamaño y al añadir o quitar hijos, como mucho una vez
 * por fotograma.
 */
export function useScrollEdges() {
    const [element, setElement] = useState<HTMLElement | null>(null);
    const [edges, setEdges] = useState<ScrollEdges>(NONE);

    useEffect(() => {
        if (!element) return;
        let frame = 0;
        const update = () => {
            frame = 0;
            const top = element.scrollTop > 1;
            const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
            setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
        };
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(update);
        };

        schedule();
        element.addEventListener("scroll", schedule, { passive: true });
        const resize = new ResizeObserver(schedule);
        resize.observe(element);
        // Con el alto máximo alcanzado la zona no cambia de tamaño aunque entren avisos
        const children = new MutationObserver(schedule);
        children.observe(element, { childList: true });

        return () => {
            cancelAnimationFrame(frame);
            element.removeEventListener("scroll", schedule);
            resize.disconnect();
            children.disconnect();
        };
    }, [element]);

    return [setElement, element ? edges : NONE] as const;
}

/** Máscara que difumina los bordes por los que queda contenido (vacía si no hay scroll) */
export function fadeEdges({ top, bottom }: ScrollEdges, size = 16): CSSProperties | undefined {
    if (!top && !bottom) return undefined;
    const mask = `linear-gradient(to bottom, ${top ? "transparent" : "#000"}, #000 ${size}px, #000 calc(100% - ${size}px), ${bottom ? "transparent" : "#000"})`;
    return { maskImage: mask, WebkitMaskImage: mask };
}
