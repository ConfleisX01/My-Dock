import { useSyncExternalStore } from "react";
import { formatAgo } from "@/components/notification/accent";

// Un solo temporizador para todos los "hace X min" a la vista, al empezar cada minuto. Sin
// ninguno montado se para. Nunca espera más de un minuto (tras suspender el equipo los
// temporizadores pueden dispararse tarde)
const listeners = new Set<() => void>();
let minute = Math.floor(Date.now() / 60_000);
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
    const now = Date.now();
    timer = setTimeout(() => {
        minute = Math.floor(Date.now() / 60_000);
        listeners.forEach((l) => l());
        schedule();
    }, 60_000 - (now % 60_000) + 50);
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
        minute = Math.floor(Date.now() / 60_000); // pudo pasar tiempo sin nadie mirando
        schedule();
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) clearTimeout(timer);
    };
}

const getMinute = () => minute;

/** "ahora", "hace 5 min", "10:32"...: se mantiene al día mientras está a la vista */
export function TimeAgo({ at }: { at: number }) {
    useSyncExternalStore(subscribe, getMinute); // vuelve a pintar al cambiar de minuto
    return <>{formatAgo(at)}</>;
}
