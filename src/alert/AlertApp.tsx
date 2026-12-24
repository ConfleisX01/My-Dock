import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { BankAlert } from "@/lib/bank-movements";
import type { SubscriptionAlert } from "@/lib/subscriptions";
import { BankCard } from "./BankCard";
import { SnoozePill, SubscriptionCard, type CardAction } from "./SubscriptionCard";

type DockAlert = BankAlert | SubscriptionAlert;

const isSubscription = (alert: DockAlert): alert is SubscriptionAlert => (alert as SubscriptionAlert).type === "subscription";

/** Cuánto queda la píldora de «Recordar mañana» antes de irse */
const PILL_MS = 2600;
/** Cuándo se quedan quietos los botones tras la entrada (para decirle a Rust dónde están) */
const SETTLE_MS = 700;

/**
 * La ventana de la tarjeta del centro de la pantalla (src-tauri/src/alert.rs): pide las tarjetas
 * de una en una, muestra cada una su tiempo y, cuando no quedan, Rust cierra la ventana. El ratón
 * la atraviesa salvo en los botones de las tarjetas que los tienen (las de las suscripciones).
 */
export function AlertApp() {
    const [current, setCurrent] = useState<{ key: number; alert: DockAlert } | null>(null);
    const [visible, setVisible] = useState(false);
    const [tucked, setTucked] = useState(false);
    const count = useRef(0);
    const started = useRef(false);

    const next = useCallback(async () => {
        const alert = await window.dockApi?.alert?.next().catch(() => null);
        if (!alert) return; // no quedan: la ventana se cierra
        count.current += 1;
        setTucked(false);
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
        // Recordar mañana: lo que dura la píldora
        const timer = setTimeout(() => setVisible(false), tucked ? PILL_MS : current.alert.durationMs);
        return () => clearTimeout(timer);
    }, [visible, current, tucked]);

    // Los botones reciben el ratón cuando se quedan quietos; antes y después, nada
    const interactive = visible && !tucked && !!current && isSubscription(current.alert) && current.alert.interactive;
    useEffect(() => {
        const api = window.dockApi?.alert;
        if (!api) return;
        if (!interactive) {
            api.setHitRegions([]);
            return;
        }
        const report = () =>
            api.setHitRegions(
                Array.from(document.querySelectorAll("[data-interactive]"), (el) => el.getBoundingClientRect())
                    .filter((r) => r.width > 0 && r.height > 0)
                    .map((r) => ({ x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) })),
            );
        const timer = setTimeout(report, SETTLE_MS);
        window.addEventListener("resize", report);
        return () => {
            clearTimeout(timer);
            window.removeEventListener("resize", report);
        };
    }, [interactive, current]);

    const act = (alert: SubscriptionAlert, action: CardAction) => {
        void window.dockApi?.alert?.action({ type: "subscription", action, id: alert.sub.id }).catch((err) => console.error("[tarjeta]", err));
        // Está bien: se va ya. Recordar mañana: se recoge hacia arriba y queda la píldora un momento
        if (action === "dismiss") setVisible(false);
        else setTucked(true);
    };

    const alert = current?.alert;
    return (
        <div className="relative flex h-screen w-screen items-center justify-center">
            <AnimatePresence onExitComplete={() => void next()}>
                {visible && current && alert && (isSubscription(alert) ? (
                    <SubscriptionCard key={current.key} alert={alert} tucked={tucked} onAction={(action) => act(alert, action)} />
                ) : (
                    <BankCard key={current.key} alert={alert} />
                ))}
            </AnimatePresence>
            <AnimatePresence>{visible && tucked && current && alert && isSubscription(alert) && <SnoozePill key={current.key} alert={alert} />}</AnimatePresence>
        </div>
    );
}
