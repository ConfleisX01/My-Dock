import { useEffect } from "react";
import { completeTimer } from "@/lib/timer";
import { useTimerStore } from "@/stores/timer.store";

// Como mucho, se vuelve a mirar cada minuto: tras suspender el equipo un temporizador largo
// puede llegar tarde
const MAX_WAIT_MS = 60_000;
// Terminó con el dock cerrado hace más de esto: se cierra sin aviso ni sonido (sería de algo pasado)
const STALE_MS = 15 * 60_000;

/** Termina el temporizador cuando llega su hora (ver lib/timer.ts). */
export function useTimer() {
    const status = useTimerStore((s) => s.status);
    const endsAt = useTimerStore((s) => s.endsAt);

    // Al arrancar: uno que terminó con el dock cerrado
    useEffect(() => {
        const { status: st, endsAt: end } = useTimerStore.getState();
        if (st === "running" && end !== null && end <= Date.now()) completeTimer({ quiet: Date.now() - end > STALE_MS });
    }, []);

    useEffect(() => {
        if (status !== "running" || endsAt === null) return;
        let timer: ReturnType<typeof setTimeout>;
        const check = () => {
            const left = endsAt - Date.now();
            if (left <= 0) return completeTimer();
            timer = setTimeout(check, Math.min(left, MAX_WAIT_MS));
        };
        check();
        return () => clearTimeout(timer);
    }, [status, endsAt]);
}
