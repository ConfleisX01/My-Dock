/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// Galería de las tarjetas del banco para ver sus animaciones en el navegador, sin Tauri:
// `npm run dev` y abrir http://127.0.0.1:5173/bank-preview.html. No entra en el build de la app
// (Vite solo compila index.html). Los movimientos son de ejemplo.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { RotateCcw } from "lucide-react";
import { BankCard } from "@/alert/BankCard";
import { MOVEMENT_KINDS, type BankAlert, type MovementKind } from "@/lib/bank-movements";
import "@/index.css";

const at = Date.now();
const base = { bank: "nu", currency: "MXN", text: "", receivedAt: at, durationMs: 30_000, test: true } as const;

const EXAMPLES: Record<MovementKind, Pick<BankAlert, "amount" | "counterpart" | "detail">> = {
    charge: { amount: 299, counterpart: "NETFLIX.COM", detail: "Tarjeta de crédito •4821" },
    purchase: { amount: 1249, counterpart: "AMAZON MX", detail: "Tarjeta de crédito •4821" },
    verify: { amount: 8450, counterpart: "LIVERPOOL", detail: "Confírmala en la app" },
    declined: { amount: 2999, counterpart: "STEAMGAMES.COM", detail: "Fondos insuficientes" },
    received: { amount: 3500, counterpart: "Ana López García", detail: "SPEI" },
    sent: { amount: 480, counterpart: "Carlos Ruiz", detail: "Desde tu cuenta Nu" },
    withdrawal: { amount: 1000, counterpart: "Cajero BBVA", detail: "Tarjeta de débito •1180" },
    refund: { amount: 649.5, counterpart: "MERCADO LIBRE", detail: "Devolución" },
    "card-payment": { amount: 5320, counterpart: null, detail: "Tarjeta de crédito •4821" },
    yield: { amount: 87.42, counterpart: "Cajitas", detail: "Rendimiento del día" },
    "card-expired": { amount: null, counterpart: null, detail: "Tarjeta virtual •7342" },
};

const KINDS = Object.keys(EXAMPLES) as MovementKind[];

function Tile({ kind, round }: { kind: MovementKind; round: number }) {
    const [own, setOwn] = useState(0);
    return (
        <section className="flex flex-col items-center gap-3">
            <div className="flex w-[380px] items-center justify-between text-[13px] text-white/60">
                <span>
                    <b className="text-white/90">{MOVEMENT_KINDS[kind].label}</b> · {kind}
                </span>
                <button onClick={() => setOwn((n) => n + 1)} className="flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-white/10">
                    <RotateCcw className="size-3.5" /> Repetir
                </button>
            </div>
            <div className="flex h-[360px] items-center">
                <BankCard key={`${round}-${own}`} alert={{ ...base, ...EXAMPLES[kind], kind }} />
            </div>
        </section>
    );
}

function Gallery() {
    const [round, setRound] = useState(0);
    return (
        // En un teléfono la tarjeta (380 px) no cabe: se encoge toda la página
        <main className="min-h-screen bg-[#111015] px-3 py-8 font-sans text-white sm:px-6" style={{ zoom: Math.min(1, window.innerWidth / 410) }}>
            <header className="mx-auto mb-6 flex max-w-[1300px] items-center justify-between">
                <h1 className="text-lg font-semibold">Tarjetas del banco · animaciones</h1>
                <button onClick={() => setRound((n) => n + 1)} className="flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-sm hover:bg-white/15">
                    <RotateCcw className="size-4" /> Repetir todas
                </button>
            </header>
            <div className="mx-auto grid max-w-[1300px] grid-cols-[repeat(auto-fill,minmax(390px,1fr))] justify-items-center gap-x-6 gap-y-2">
                {KINDS.map((kind) => (
                    <Tile key={kind} kind={kind} round={round} />
                ))}
            </div>
        </main>
    );
}

document.body.style.overflow = "auto";
createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <MotionConfig reducedMotion="user">
            <Gallery />
        </MotionConfig>
    </StrictMode>
);
