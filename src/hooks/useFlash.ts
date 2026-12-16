import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Señal que se enciende un momento (p. ej. la marca de "copiado"). Volver a encenderla alarga la
 * cuenta en vez de apagarse con el temporizador de antes, y al desmontar no queda nada pendiente.
 */
export function useFlash(ms: number) {
    const [on, setOn] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    const flash = useCallback(() => {
        clearTimeout(timer.current);
        setOn(true);
        timer.current = setTimeout(() => setOn(false), ms);
    }, [ms]);
    return [on, flash] as const;
}
