import { useEffect, useRef, useState } from "react";
import type { DockNotification, NotificationVariant } from "../types";
import {
    DEFAULT_ACCENT,
    LISTENING_ACCENT,
    VARIANT_ACCENT,
    variantToMood,
    type MascotMood,
} from "../mascot/mascot";

const REACTION_MS = 4500; // cuánto dura la reacción a una notificación nueva
const SLEEP_AFTER_MS = 60_000; // sin actividad ni música => se duerme

interface Options {
    notifications: DockNotification[];
    isPlaying: boolean;
}

/**
 * Deriva el ánimo de la mascota (y el color de acento del dock) a partir del estado:
 *  - llega una notificación  -> reacciona según su tipo durante unos segundos
 *  - suena música            -> "listening"
 *  - nada durante 1 minuto   -> "sleepy"
 */
export function useMascotMood({ notifications, isPlaying }: Options) {
    const total = notifications.reduce((sum, n) => sum + (n.count ?? 1), 0);
    const latestVariant: NotificationVariant = notifications[0]?.variant ?? "default";

    const [reaction, setReaction] = useState<NotificationVariant | null>(null);
    const [pulse, setPulse] = useState(0); // sube con cada llegada: permite repetir la animación
    const [sleepy, setSleepy] = useState(false);

    const prevTotal = useRef(total);
    const timer = useRef<number | undefined>(undefined);

    // Llegó algo nuevo (el total sube; descartar notificaciones lo baja y no cuenta)
    useEffect(() => {
        const arrived = total > prevTotal.current;
        prevTotal.current = total;
        if (!arrived) return;

        setReaction(latestVariant);
        setPulse((p) => p + 1);

        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setReaction(null), REACTION_MS);
    }, [total, latestVariant]);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    // Inactividad
    useEffect(() => {
        setSleepy(false);
        if (isPlaying || reaction) return;

        const t = window.setTimeout(() => setSleepy(true), SLEEP_AFTER_MS);
        return () => window.clearTimeout(t);
    }, [isPlaying, reaction, total]);

    const mood: MascotMood = reaction
        ? variantToMood(reaction)
        : isPlaying
            ? "listening"
            : sleepy
                ? "sleepy"
                : "idle";

    const accent = reaction ? VARIANT_ACCENT[reaction] : isPlaying ? LISTENING_ACCENT : DEFAULT_ACCENT;

    return { mood, accent, pulse };
}