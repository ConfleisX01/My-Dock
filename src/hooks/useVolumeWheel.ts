import { useEffect, useRef, useState, type WheelEvent } from "react";
import { useMediaStore } from "@/stores/media.store";

const STEP = 2; // % por "muesca" de la rueda
const NOTCH_PX = 100; // lo que mueve una muesca en Chromium; los touchpads mandan trozos más pequeños
const FLUSH_MS = 60; // agrupa los pasos de un giro rápido en un solo comando
const HUD_MS = 1200;

const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

// Cambio inmediato en la UI; el helper responde con el nivel real y lo corrige si hace falta
function optimistic(delta: number) {
    const { volume, setVolume } = useMediaStore.getState();
    if (volume) setVolume({ level: clamp(volume.level + delta), muted: delta > 0 ? false : volume.muted });
}

/**
 * Rueda del ratón → volumen general de Windows. Devuelve el manejador y si debe verse el
 * indicador (unos instantes tras el último giro).
 */
export function useVolumeWheel() {
    const [hud, setHud] = useState(false);
    const accumulated = useRef(0);
    const pending = useRef(0);
    const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const hudTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    // Solo usa refs: vale la de cualquier render
    const flush = () => {
        flushTimer.current = undefined;
        const delta = pending.current;
        pending.current = 0;
        if (delta) window.dockApi?.mediaCommand(`volume ${delta > 0 ? "+" : "-"}${Math.abs(delta)}`);
    };

    useEffect(() => () => {
        // Lo que quedaba por mandar se manda (la UI ya lo mostraba)
        clearTimeout(flushTimer.current);
        flush();
        clearTimeout(hudTimer.current);
    }, []);

    const onWheel = (e: WheelEvent) => {
        // deltaMode 1 = líneas (algunos ratones): ~33 px por línea
        accumulated.current += -(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY);
        const steps = Math.trunc(accumulated.current / NOTCH_PX);
        if (!steps) return;
        accumulated.current -= steps * NOTCH_PX;

        const delta = steps * STEP;
        optimistic(delta);
        pending.current += delta;
        flushTimer.current ??= setTimeout(flush, FLUSH_MS);

        setHud(true);
        clearTimeout(hudTimer.current);
        hudTimer.current = setTimeout(() => setHud(false), HUD_MS);
    };

    return { onWheel, hud };
}
