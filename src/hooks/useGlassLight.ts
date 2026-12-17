import { useEffect } from "react";
import { onPointerOut } from "@/lib/pointer-out";

// Superficies del tema que tienen la luz (ver pill-surface y pill-highlight en index.css)
const SURFACE = ".pill-surface, .pill-highlight";
// Luz más intensa mientras sigue al puntero que en reposo (GLASS_REST_LIGHT en lib/themes.ts)
const TRACKING = "0.42";

/**
 * Cristal líquido: el punto de luz de la superficie que hay bajo el puntero lo sigue (variables
 * --glass-x/--glass-y en esa superficie, relativas a ella). Al salir vuelve a su sitio de reposo.
 * Un cambio como mucho por fotograma y solo en esa superficie. Los observadores de las islas no se
 * despiertan por él (ver lib/observe.ts). Nada con "reducir animaciones" en Windows.
 */
export function useGlassLight(on: boolean) {
    useEffect(() => {
        if (!on || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        let target: HTMLElement | null = null;
        let frame = 0;
        let x = 0;
        let y = 0;

        const clear = () => {
            cancelAnimationFrame(frame);
            frame = 0;
            if (!target) return;
            target.style.removeProperty("--glass-x");
            target.style.removeProperty("--glass-y");
            target.style.removeProperty("--glass-light");
            target = null;
        };

        const paint = () => {
            frame = 0;
            if (!target?.isConnected) return clear();
            const r = target.getBoundingClientRect();
            target.style.setProperty("--glass-x", `${Math.round(x - r.left)}px`);
            target.style.setProperty("--glass-y", `${Math.round(y - r.top)}px`);
            target.style.setProperty("--glass-light", TRACKING);
        };

        const onMove = (e: PointerEvent) => {
            const el = e.target instanceof Element ? e.target.closest<HTMLElement>(SURFACE) : null;
            if (el !== target) {
                clear();
                target = el;
            }
            if (!target) return;
            x = e.clientX;
            y = e.clientY;
            frame ||= requestAnimationFrame(paint);
        };

        document.addEventListener("pointermove", onMove, { passive: true });
        document.documentElement.addEventListener("mouseleave", clear);
        // Con el click-through puede no llegar mouseleave: Rust avisa de que el puntero salió
        const offOut = onPointerOut(clear);
        return () => {
            clear();
            document.removeEventListener("pointermove", onMove);
            document.documentElement.removeEventListener("mouseleave", clear);
            offOut();
        };
    }, [on]);
}
