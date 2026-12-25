import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { BankAlert } from "@/lib/bank-movements";
import type { PackageAlert } from "@/lib/packages";
import type { SubscriptionAlert } from "@/lib/subscriptions";
import { BankCard } from "./BankCard";
import { PackageCard, PackagePill, type PackageCardAction } from "./PackageCard";
import { SnoozePill, SubscriptionCard, type CardAction } from "./SubscriptionCard";

type DockAlert = BankAlert | SubscriptionAlert | PackageAlert;

const isSubscription = (alert: DockAlert): alert is SubscriptionAlert => (alert as SubscriptionAlert).type === "subscription";
const isPackage = (alert: DockAlert): alert is PackageAlert => (alert as PackageAlert).type === "package";

/** Cuánto queda la píldora (de «Recordar mañana» o de «guardado en el dock») antes de irse */
const PILL_MS = 2600;
/** Cuándo se quedan quietos los botones tras la entrada (para decirle a Rust dónde están) */
const SETTLE_MS = 700;

/**
 * La ventana de la tarjeta del centro de la pantalla (src-tauri/src/alert.rs): pide las tarjetas
 * de una en una, muestra cada una su tiempo y, cuando no quedan, Rust cierra la ventana. El ratón
 * la atraviesa salvo en los botones de las tarjetas que los tienen (suscripciones y problemas de
 * un paquete).
 */
export function AlertApp() {
    const [current, setCurrent] = useState<{ key: number; alert: DockAlert } | null>(null);
    const [visible, setVisible] = useState(false);
    /** Se recogió hacia arriba: con «Recordar mañana» o, al terminar, guardada en el dock (paquetes) */
    const [tucked, setTucked] = useState<"snooze" | "saved" | null>(null);
    const count = useRef(0);
    const started = useRef(false);

    const next = useCallback(async () => {
        const alert = await window.dockApi?.alert?.next().catch(() => null);
        if (!alert) return; // no quedan: la ventana se cierra
        count.current += 1;
        setTucked(null);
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
        const { alert } = current;
        // Recogida: lo que dura la píldora. Si no, su tiempo; los paquetes con día de llegada se
        // guardan en el dock al terminar
        const timer = tucked
            ? setTimeout(() => setVisible(false), PILL_MS)
            : setTimeout(() => (isPackage(alert) && alert.tuck ? setTucked("saved") : setVisible(false)), alert.durationMs);
        return () => clearTimeout(timer);
    }, [visible, current, tucked]);

    // Los botones reciben el ratón cuando se quedan quietos; antes y después, nada
    const alert = current?.alert;
    const interactive = visible && !tucked && !!alert && (isSubscription(alert) || isPackage(alert)) && alert.interactive;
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
        // Otra vez al rato: la de un problema se sacude justo después de entrar
        const timers = [setTimeout(report, SETTLE_MS), setTimeout(report, SETTLE_MS + 600)];
        window.addEventListener("resize", report);
        return () => {
            timers.forEach(clearTimeout);
            window.removeEventListener("resize", report);
        };
    }, [interactive, current]);

    const actSubscription = (alert: SubscriptionAlert, action: CardAction) => {
        void window.dockApi?.alert?.action({ type: "subscription", action, id: alert.sub.id }).catch((err) => console.error("[tarjeta]", err));
        // Está bien: se va ya. Recordar mañana: se recoge hacia arriba y queda la píldora un momento
        if (action === "dismiss") setVisible(false);
        else setTucked("snooze");
    };

    const actPackage = (alert: PackageAlert, action: PackageCardAction) => {
        void window.dockApi?.alert?.action({ type: "package", action, id: alert.pkg.id }).catch((err) => console.error("[tarjeta]", err));
        // Ver detalles abre la tienda en el navegador; Recordar mañana se recoge como la de las suscripciones
        if (action === "snooze") setTucked("snooze");
        else setVisible(false);
    };

    const card = () => {
        if (!current || !alert) return null;
        if (isSubscription(alert)) return <SubscriptionCard key={current.key} alert={alert} tucked={tucked !== null} onAction={(action) => actSubscription(alert, action)} />;
        if (isPackage(alert)) return <PackageCard key={current.key} alert={alert} tucked={tucked !== null} onAction={(action) => actPackage(alert, action)} />;
        return <BankCard key={current.key} alert={alert} />;
    };
    const pill = () => {
        if (!current || !alert || !tucked) return null;
        if (isSubscription(alert)) return <SnoozePill key={current.key} alert={alert} />;
        if (isPackage(alert)) return <PackagePill key={current.key} alert={alert} snoozed={tucked === "snooze"} />;
        return null;
    };

    return (
        <div className="relative flex h-screen w-screen items-center justify-center">
            <AnimatePresence onExitComplete={() => void next()}>{visible && card()}</AnimatePresence>
            <AnimatePresence>{visible && pill()}</AnimatePresence>
        </div>
    );
}
