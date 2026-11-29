import { useEffect, useState } from "react";

export type NowUnit = "second" | "minute" | "day";

// Margen máximo entre comprobaciones: tras suspender el equipo los temporizadores pueden
// dispararse tarde, así que nunca se espera más de esto para volver a mirar la hora
const MAX_WAIT_MS = 60_000;

// Inicio del siguiente segundo / minuto / día (hora local)
function nextBoundary(date: Date, unit: NowUnit) {
    const next = new Date(date);
    if (unit === "second") next.setMilliseconds(1000);
    else if (unit === "minute") next.setSeconds(60, 0);
    else next.setHours(24, 0, 0, 0);
    return next.getTime();
}

const sameUnit = (a: Date, b: Date, unit: NowUnit) => {
    if (unit === "second") return Math.floor(a.getTime() / 1000) === Math.floor(b.getTime() / 1000);
    if (unit === "minute") return a.getMinutes() === b.getMinutes() && a.getHours() === b.getHours() && a.toDateString() === b.toDateString();
    return a.toDateString() === b.toDateString();
};

/**
 * Hora actual que solo provoca un render cuando cambia la unidad indicada: un reloj que
 * muestra minutos no se vuelve a pintar cada segundo. Con `active = false` se detiene el
 * temporizador (p. ej. contenido que solo se ve con la píldora abierta) y se conserva el
 * último valor; al reactivarse se actualiza al momento.
 */
export function useNow(unit: NowUnit = "minute", active = true) {
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        if (!active) return;
        let timer: ReturnType<typeof setTimeout>;

        const tick = () => {
            const current = new Date();
            // Devolver el mismo objeto evita el render si no cambió lo que se muestra
            setNow((prev) => (sameUnit(prev, current, unit) ? prev : current));
            const delay = nextBoundary(current, unit) - current.getTime();
            timer = setTimeout(tick, Math.min(delay, MAX_WAIT_MS));
        };

        // Primera comprobación inmediata: al pasar de minutos a segundos (o reactivarse)
        // el valor guardado puede estar desfasado
        timer = setTimeout(tick, 0);
        return () => clearTimeout(timer);
    }, [unit, active]);

    return now;
}
