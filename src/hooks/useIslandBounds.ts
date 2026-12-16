import { useEffect } from "react";
import { movesIslands } from "@/lib/observe";

// Mismo criterio que el click-through (tauri-bridge.ts): lo que recibe clics es lo que cuenta como "isla"
const ISLAND_SELECTOR = "[data-interactive], [data-radix-popper-content-wrapper]";
// Capas modales (ScreenPanel) que no cuentan: mientras están abiertas el dock debe seguir encima
const EXCLUDE_SELECTOR = "[data-island-exclude]";
// Como mucho un envío cada tanto: hay animaciones que cambian el tamaño en cada fotograma
// (la lupa de la barra de apps) y la capa de ventana no necesita esa precisión
const MIN_INTERVAL_MS = 100;

/**
 * Informa al backend de dónde están las islas para que el dock se quede detrás de la
 * ventana activa cuando esta las tape (ver src-tauri/src/window_layer.rs).
 */
export function useIslandBounds() {
    useEffect(() => {
        let frame = 0;
        let last = "";
        let lastSent = 0;
        let trailing: ReturnType<typeof setTimeout> | undefined;

        const report = () => {
            const rects = Array.from(document.querySelectorAll(ISLAND_SELECTOR))
                .filter((el) => !el.closest(EXCLUDE_SELECTOR))
                .map((el) => el.getBoundingClientRect())
                .filter((r) => r.width > 0 && r.height > 0)
                .map((r) => ({
                    x: Math.round(r.x),
                    y: Math.round(r.y),
                    width: Math.round(r.width),
                    height: Math.round(r.height),
                }));

            const key = JSON.stringify(rects);
            if (key === last) return; // las animaciones disparan muchos cambios sin mover nada

            // Demasiado pronto: se reintenta al final del intervalo, ya con la posición de entonces
            const wait = MIN_INTERVAL_MS - (performance.now() - lastSent);
            if (wait > 0) {
                clearTimeout(trailing);
                trailing = setTimeout(report, wait);
                return;
            }

            last = key;
            lastSent = performance.now();
            window.dockApi?.setIslands(rects);
        };

        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(report);
        };

        // Las islas se expanden/colapsan con animaciones de motion (cambian el atributo style)
        const observer = new MutationObserver((records) => movesIslands(records) && schedule());
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style"],
        });

        document.addEventListener("transitionend", schedule, true);
        document.addEventListener("animationend", schedule, true);
        window.addEventListener("resize", schedule);

        schedule();

        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(trailing);
            observer.disconnect();
            document.removeEventListener("transitionend", schedule, true);
            document.removeEventListener("animationend", schedule, true);
            window.removeEventListener("resize", schedule);
        };
    }, []);
}
