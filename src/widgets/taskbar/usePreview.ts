import { useEffect, useRef, useState } from "react";

const OPEN_DELAY_MS = 400; // pasar por encima de camino a otro icono no las abre
const CLOSE_DELAY_MS = 300; // margen para ir del icono a las vistas previas

/**
 * Vistas previas de un icono: se abren tras un momento con el puntero encima y se cierran poco
 * después de salir (del icono y de ellas, que son hijas suyas en el DOM).
 */
export function usePreview(enabled: boolean) {
    const [requested, setOpen] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => () => clearTimeout(timer.current), []);

    const enter = () => {
        clearTimeout(timer.current);
        if (enabled && !requested) timer.current = setTimeout(() => setOpen(true), OPEN_DELAY_MS);
    };
    const leave = () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
    };
    const close = () => {
        clearTimeout(timer.current);
        setOpen(false);
    };

    return { open: enabled && requested, enter, leave, close };
}
