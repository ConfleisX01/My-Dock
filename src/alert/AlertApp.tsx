import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { BankAlert } from "@/lib/bank-movements";
import { BankCard } from "./BankCard";

/**
 * La ventana de la tarjeta del centro de la pantalla (src-tauri/src/alert.rs): pide las tarjetas
 * de una en una, muestra cada una su tiempo y, cuando no quedan, Rust cierra la ventana. No recibe
 * el ratón: se va sola.
 */
export function AlertApp() {
    const [current, setCurrent] = useState<{ key: number; alert: BankAlert } | null>(null);
    const [visible, setVisible] = useState(false);
    const count = useRef(0);
    const started = useRef(false);

    const next = useCallback(async () => {
        const alert = await window.dockApi?.alert?.next().catch(() => null);
        if (!alert) return; // no quedan: la ventana se cierra
        count.current += 1;
        setCurrent({ key: count.current, alert });
        setVisible(true);
    }, []);

    // Una sola vez (en desarrollo, StrictMode monta dos veces y se llevaría dos tarjetas)
    useEffect(() => {
        if (started.current) return;
        started.current = true;
        void next();
    }, [next]);

    useEffect(() => {
        if (!visible || !current) return;
        const timer = setTimeout(() => setVisible(false), current.alert.durationMs);
        return () => clearTimeout(timer);
    }, [visible, current]);

    return (
        <div className="flex h-screen w-screen items-center justify-center">
            <AnimatePresence onExitComplete={() => void next()}>
                {visible && current && <BankCard key={current.key} alert={current.alert} />}
            </AnimatePresence>
        </div>
    );
}
