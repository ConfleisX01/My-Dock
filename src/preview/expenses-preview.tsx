/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// Tus gastos en el navegador, sin Tauri: `npm run dev` y abrir http://127.0.0.1:5173/expenses-preview.html.
// No entra en el build de la app (Vite solo compila index.html). Los movimientos son de ejemplo
// (comercios conocidos y personas inventadas), en el localStorage de este navegador: no tocan los del
// dock. `?empty`: sin movimientos; `?cards`: la tarjeta del banco con el presupuesto, de Nu y de Klar.
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { BankCard } from "@/alert/BankCard";
import { ExpensesSection } from "@/components/sections/ExpensesSection";
import { useThemeVars } from "@/hooks/useThemeVars";
import { parseMovementText, type BankAlert, type BankId } from "@/lib/bank-movements";
import { entryFromMovement, guessCategory, type Entry, type EntryDraft } from "@/lib/expenses";
import { useExpensesStore } from "@/stores/expenses.store";
import { ExpensesWidget } from "@/widgets/pill/ExpensesWidget";
import "@/index.css";

const params = new URLSearchParams(location.search);

// Siempre los mismos números (un generador con semilla)
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];

const at = (monthOffset: number, day: number, hour: number) => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + monthOffset, day, hour, Math.floor(rand() * 60)).getTime();
};

const PURCHASES: [string, number, number][] = [
    ["OXXO", 35, 160], ["UBER *TRIP", 70, 190], ["STARBUCKS", 85, 140], ["WALMART SUPERCENTER", 420, 1300], ["TAQUERIA EL PASTOR", 110, 260],
    ["PEMEX", 600, 900], ["FARMACIAS DEL AHORRO", 90, 380], ["CINEPOLIS", 180, 320], ["AMAZON MX", 250, 1600], ["DIDI FOOD", 160, 330], ["LA COMER", 300, 900],
];

function sampleEntries(): Entry[] {
    const drafts: EntryDraft[] = [];
    const bank = (b: BankId, text: string, when: number) => {
        const m = parseMovementText(b, "", text, when);
        const d = m && entryFromMovement(m, {}, null);
        if (d) drafts.push(d);
    };
    const cash = (note: string, amount: number, when: number) =>
        drafts.push({ at: when, amount, currency: "MXN", flow: "out", kind: null, account: "cash", merchant: null, note, category: guessCategory(null, "out", note), skip: null, detail: null, text: null, source: null });
    const today = new Date().getDate();
    for (const month of [-1, 0]) {
        const last = month === 0 ? today : 30;
        for (let day = 1; day <= last; day++) {
            const count = Math.floor(rand() * 3);
            for (let i = 0; i < count; i++) {
                const [name, min, max] = pick(PURCHASES);
                const amount = Math.round((min + rand() * (max - min)) * 100) / 100;
                bank(rand() < 0.55 ? "nu" : "klar", `Compraste $${amount.toFixed(2)} en ${name} con tu tarjeta de crédito`, at(month, day, 9 + Math.floor(rand() * 12)));
            }
        }
        bank("nu", "Se realizó un cargo de $299.00 de NETFLIX.COM a tu tarjeta de crédito.", at(month, 3, 7));
        bank("klar", "Se realizó un cargo de $129.00 de SPOTIFY a tu tarjeta.", at(month, 8, 7));
        bank("klar", "Realizaste un pago de $612.00 a CFE", at(month, 12, 18));
        bank("nu", "Recibiste $14,500.00 de EMPRESA EJEMPLO SA DE CV por SPEI", at(month, 1, 10));
        bank("nu", "Recibiste $14,500.00 de EMPRESA EJEMPLO SA DE CV por SPEI", at(month, 15, 10));
        bank("nu", "Enviaste $1,800.00 a Carlos Ruiz por SPEI", at(month, 6, 20));
        bank("klar", "Retiraste $1,000.00 en cajero", at(month, 10, 14));
        cash("Tacos con Ana", 180, at(month, 9, 21));
        cash("Propina", 50, at(month, 11, 15));
    }
    // Entre tus cuentas: sale de Nu y entra en Klar; y el pago de tu tarjeta
    bank("nu", "Enviaste $3,000.00 a Klar", at(0, Math.max(1, today - 2), 12));
    bank("klar", "Recibiste $3,000.00 de NU MEXICO", at(0, Math.max(1, today - 2), 12) + 60_000);
    bank("klar", "Recibimos tu pago de $4,250.00", at(0, Math.max(1, today - 1), 9));
    bank("nu", "Compraste US$19.99 en STEAMGAMES.COM", at(0, Math.max(1, today - 3), 22));
    bank("nu", "Tus Cajitas generaron $41.27 de rendimiento", at(0, Math.max(1, today - 1), 8));

    // Como si hubieran llegado en orden (así se encuentran las parejas)
    useExpensesStore.setState({ entries: [] });
    for (const d of drafts.sort((x, y) => x.at - y.at)) useExpensesStore.getState().record(d);
    return useExpensesStore.getState().entries;
}

function SectionPreview() {
    useThemeVars();
    useEffect(() => {
        if (params.has("empty")) {
            useExpensesStore.setState({ entries: [], budgets: {}, rules: {}, imported: true });
            return;
        }
        const entries = sampleEntries();
        useExpensesStore.setState({ entries, budgets: { total: 18000, food: 2500, transport: 1500, fun: 600 }, rules: { "tacos con ana": "food" }, imported: true });
    }, []);
    return (
        <main className="min-h-screen bg-[#0b0b0f] p-6 font-sans text-pill-fg">
            <div className="mx-auto flex w-[700px] flex-col gap-6">
                <div className="flex justify-end gap-2">
                    <ExpensesWidget />
                </div>
                <div className="pill-scope rounded-2xl bg-(--panel-bg) px-7 py-5">
                    <ExpensesSection />
                </div>
            </div>
        </main>
    );
}

const card = (bank: BankId, text: string, budget: BankAlert["budget"]): BankAlert => ({
    ...parseMovementText(bank, "", text, Date.now())!,
    durationMs: 60_000,
    budget,
});

function CardsPreview() {
    return (
        <main className="flex min-h-screen flex-wrap items-center justify-center gap-16 bg-[#2b2d35] p-10 font-sans text-white">
            <BankCard alert={card("nu", "Compraste $245.50 en STARBUCKS con tu tarjeta de crédito terminación 4821", { name: "Comida", spent: 2140.5, limit: 2500 })} />
            <BankCard alert={card("klar", "Hiciste una compra de $389.00 en UBER *TRIP con tu tarjeta de crédito", { name: "Transporte", spent: 1689, limit: 1500 })} />
        </main>
    );
}

document.body.style.overflow = "auto";
createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <MotionConfig reducedMotion="user">{params.has("cards") ? <CardsPreview /> : <SectionPreview />}</MotionConfig>
    </StrictMode>,
);
