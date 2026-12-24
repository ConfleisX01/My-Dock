/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// Galería de las tarjetas de las suscripciones para ver sus animaciones en el navegador, sin
// Tauri: `npm run dev` y abrir http://127.0.0.1:5173/subscription-preview.html. No entra en el
// build de la app (Vite solo compila index.html). Los servicios son de ejemplo.
// `?solo=<id>` muestra solo una, en una ventana del tamaño de la de verdad (520×520), al llamar a
// window.__mount() (para sacar fotogramas)
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, MotionConfig } from "motion/react";
import { RotateCcw } from "lucide-react";
import { SnoozePill, SubscriptionCard } from "@/alert/SubscriptionCard";
import { addDays, isoDate, type SubscriptionAlert, type SubscriptionCardData } from "@/lib/subscriptions";
import "@/index.css";

const today = isoDate(new Date());
const at = new Date(`${today}T09:00:00`).getTime();
const sub = (patch: Partial<SubscriptionCardData>): SubscriptionCardData => ({
    id: crypto.randomUUID(), name: "Streamly", amount: 219, currency: "MXN", cycle: "monthly", color: "#d6234f", icon: "tv",
    nextCharge: addDays(today, 1), plan: "Premium", card: "Tarjeta de crédito Nu •4821", ...patch,
});
const card = (variant: SubscriptionAlert["variant"], s: SubscriptionCardData, extra: Partial<SubscriptionAlert> = {}): SubscriptionAlert =>
    ({ type: "subscription", variant, sub: s, at, durationMs: 30_000, interactive: false, snoozeLabel: "Mañana, 9:00 a. m.", ...extra });

const week = [sub({}), sub({ name: "Nubo", color: "#2563eb", icon: "cloud", amount: 199, nextCharge: addDays(today, 3) }), sub({ name: "Sonora", color: "#14813f", icon: "music", amount: 149, nextCharge: addDays(today, 5) })];

const EXAMPLES: { id: string; label: string; alert: SubscriptionAlert; snooze?: boolean }[] = [
    { id: "renewal", label: "A · Renovación", alert: card("renewal", sub({})) },
    { id: "price", label: "B · Sube el precio", alert: card("price", sub({ name: "Nubo", color: "#2563eb", icon: "cloud", previousAmount: 199, plan: "200 GB", nextCharge: addDays(today, 2) })) },
    { id: "actions", label: "C · Con acciones", alert: card("renewal", sub({ name: "Arcadia Pass", color: "#7c3aed", icon: "gamepad", amount: 249, plan: "Ultimate" }), { interactive: true }) },
    { id: "snooze", label: "C · Recordar mañana", alert: card("renewal", sub({ name: "Arcadia Pass", color: "#7c3aed", icon: "gamepad", amount: 249, plan: "Ultimate" }), { interactive: true }), snooze: true },
    { id: "today", label: "D · Se cobra hoy", alert: card("today", sub({ name: "Sonora", color: "#14813f", icon: "music", amount: 129, plan: "Familiar", nextCharge: today })) },
    { id: "countdown", label: "D · Cuenta atrás", alert: card("today", sub({ name: "Arcadia Pass", color: "#7c3aed", icon: "gamepad", amount: 249, plan: "Ultimate", nextCharge: today, chargeTime: "12:20" })) },
    { id: "trial", label: "E · Prueba gratis", alert: card("trial", sub({ name: "Lumen+", color: "#c2410c", icon: "sparkles", amount: 149, trialDays: 7, plan: "Estándar", nextCharge: addDays(today, 2) }), { interactive: true }) },
    { id: "summary", label: "F · Resumen", alert: card("summary", week[0], { items: week }) },
];

function Demo({ example }: { example: (typeof EXAMPLES)[number] }) {
    const [tucked, setTucked] = useState(false);
    useEffect(() => {
        if (!example.snooze) return;
        const timer = setTimeout(() => setTucked(true), 1200);
        return () => clearTimeout(timer);
    }, [example.snooze]);
    return (
        <div className="relative flex items-center justify-center" style={{ width: 520, height: 520 }}>
            <SubscriptionCard alert={example.alert} tucked={tucked} onAction={(a) => a === "snooze" && setTucked(true)} />
            <AnimatePresence>{tucked && <SnoozePill alert={example.alert} />}</AnimatePresence>
        </div>
    );
}

function Solo({ id }: { id: string }) {
    const [mounted, setMounted] = useState(false);
    useEffect(() => {
        (window as unknown as { __mount: () => void }).__mount = () => setMounted(true);
    }, []);
    const example = EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0];
    return <main className="h-screen w-screen overflow-hidden bg-[#2b2d35] font-sans text-white">{mounted && <Demo example={example} />}</main>;
}

function Gallery() {
    const [round, setRound] = useState(0);
    return (
        <main className="min-h-screen bg-[#111015] px-3 py-8 font-sans text-white sm:px-6">
            <header className="mx-auto mb-2 flex max-w-[1640px] items-center justify-between">
                <h1 className="text-lg font-semibold">Suscripciones · tarjetas y animaciones</h1>
                <button onClick={() => setRound((n) => n + 1)} className="flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-sm hover:bg-white/15">
                    <RotateCcw className="size-4" /> Repetir todas
                </button>
            </header>
            <div className="mx-auto grid max-w-[1640px] grid-cols-[repeat(auto-fill,minmax(520px,1fr))] justify-items-center">
                {EXAMPLES.map((example) => (
                    <section key={example.id} className="flex flex-col items-center">
                        <p className="w-[380px] text-[13px] font-semibold text-white/80">{example.label}</p>
                        <Demo key={round} example={example} />
                    </section>
                ))}
            </div>
        </main>
    );
}

const solo = new URLSearchParams(location.search).get("solo");
document.body.style.overflow = "auto";
createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <MotionConfig reducedMotion="user">{solo ? <Solo id={solo} /> : <Gallery />}</MotionConfig>
    </StrictMode>,
);
