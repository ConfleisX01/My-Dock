import { useCallback, useEffect, useRef, useState } from "react";
import { onPointerOut } from "@/lib/pointer-out";

const OPEN_DELAY_MS = 80; // casi al instante; solo filtra pasar volando por encima de la barra
const CLOSE_DELAY_MS = 300; // margen para ir del icono a las vistas previas

/** Las vistas previas abiertas ahora (solo hay unas a la vez): de qué icono y cómo cerrarlas */
let current: { owner: object; close: () => void } | null = null;

/**
 * Vistas previas de un icono: se abren nada más llegar el puntero y se cierran poco después de
 * salir (del icono y de ellas, que son hijas suyas en el DOM). Con unas ya abiertas, pasar a otro
 * icono cambia al momento.
 */
export function usePreview(enabled: boolean) {
    const [requested, setOpen] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [owner] = useState(() => ({})); // identifica a este icono

    const close = useCallback(() => {
        clearTimeout(timer.current);
        setOpen(false);
        if (current?.owner === owner) current = null;
    }, [owner]);

    useEffect(
        () => () => {
            clearTimeout(timer.current);
            if (current?.owner === owner) current = null;
        },
        [owner]
    );

    const show = () => {
        if (current && current.owner !== owner) current.close(); // las de otro icono se cierran ya
        current = { owner, close };
        setOpen(true);
    };

    const enter = () => {
        clearTimeout(timer.current);
        if (!enabled || requested) return;
        if (current) show();
        else timer.current = setTimeout(show, OPEN_DELAY_MS);
    };
    const leave = useCallback(() => {
        clearTimeout(timer.current);
        timer.current = setTimeout(close, CLOSE_DELAY_MS);
    }, [close]);

    // Fuera de la barra sin que llegara pointerleave: se cierran igual
    useEffect(() => onPointerOut(() => current?.owner === owner && leave()), [owner, leave]);

    return { open: enabled && requested, enter, leave, close };
}
