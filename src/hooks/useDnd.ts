import { useEffect } from "react";
import { endDnd } from "@/lib/dnd";
import { useDndStore } from "@/stores/dnd.store";

// setTimeout no admite más de ~24,8 días; además, tras suspender el equipo puede llegar tarde:
// se vuelve a mirar como mucho cada minuto
const MAX_WAIT_MS = 60_000;
// Caducado hace más de esto al arrancar el dock: se termina sin resumen (sería de algo pasado)
const STALE_MS = 15 * 60_000;

/** Termina No molestar cuando llega su hora (ver lib/dnd.ts). */
export function useDnd() {
    const active = useDndStore((s) => s.active);
    const until = useDndStore((s) => s.until);

    // Al arrancar: uno que caducó con el dock cerrado
    useEffect(() => {
        const { active: on, until: end } = useDndStore.getState();
        if (on && end !== null && end <= Date.now()) endDnd({ summary: Date.now() - end < STALE_MS });
    }, []);

    useEffect(() => {
        if (!active || until === null) return;
        let timer: ReturnType<typeof setTimeout>;
        const check = () => {
            const left = until - Date.now();
            if (left <= 0) return endDnd();
            timer = setTimeout(check, Math.min(left, MAX_WAIT_MS));
        };
        check();
        return () => clearTimeout(timer);
    }, [active, until]);
}
