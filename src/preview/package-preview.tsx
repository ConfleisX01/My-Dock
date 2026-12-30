/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// Galería de las tarjetas de los paquetes para ver sus animaciones en el navegador, sin Tauri:
// `npm run dev` y abrir http://127.0.0.1:5173/package-preview.html. No entra en el build de la app
// (Vite solo compila index.html). La tienda y las paqueterías son de ejemplo.
// `?solo=<id>` muestra solo una, en una ventana del tamaño de la de verdad (520×520), al llamar a
// window.__mount() (para sacar fotogramas); `&auto` la monta sola al cargar. `?settings`: la página
// de Configuración › Paquetes y la píldora del dock, con paquetes de ejemplo (en el localStorage de
// este navegador; no toca los del dock)
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, MotionConfig } from "motion/react";
import { RotateCcw } from "lucide-react";
import { PackageCard, PackagePill } from "@/alert/PackageCard";
import { PackagesSection } from "@/components/sections/PackagesSection";
import { useThemeVars } from "@/hooks/useThemeVars";
import { parsePackageEmail } from "@/lib/package-email";
import { applyPackageEvent, stateKey, type PackageAlert, type PackageCardData, type TrackedPackage } from "@/lib/packages";
import { addDays, isoDate } from "@/lib/subscriptions";
import { usePackagesStore } from "@/stores/packages.store";
import { PackagesWidget } from "@/widgets/pill/PackagesWidget";
import "@/index.css";

const today = isoDate(new Date());
const at = new Date(`${today}T10:12:00`).getTime();
const pkg = (patch: Partial<PackageCardData>): PackageCardData => ({
    id: crypto.randomUUID(), store: "mercadolibre", storeName: "Kiosko", domain: "", product: "Audífonos inalámbricos", items: 1, status: "shipped",
    problem: null, reason: null, eta: addDays(today, 2), etaFrom: null, window: null, carrier: "Envíos Colibrí", tracking: "7731", receivedBy: null,
    stops: null, minutes: null, attended: false, pickup: null, updatedAt: at, ...patch,
});
const card = (variant: PackageAlert["variant"], p: PackageCardData, extra: Partial<PackageAlert> = {}): PackageAlert =>
    ({ type: "package", variant, pkg: p, at, durationMs: 30_000, interactive: variant === "problem", snoozeLabel: "Mañana, 9:00 a. m.", ...extra });

const several = [
    pkg({ product: "Teclado mecánico", status: "out", eta: today }),
    pkg({ product: "Lámpara de escritorio", eta: today, carrier: "Ruta Veloz" }),
    pkg({ product: "Mochila urbana", eta: addDays(today, 1), carrier: null }),
];

const EXAMPLES: { id: string; label: string; alert: PackageAlert; tuck?: "saved" | "snooze" }[] = [
    { id: "transit", label: "A · En camino", alert: card("transit", pkg({})) },
    { id: "today", label: "B · Llega hoy", alert: card("today", pkg({ product: "Lámpara de escritorio", status: "out", eta: today, window: { from: "14:00", to: "18:00" }, carrier: "Ruta Veloz", attended: true, updatedAt: new Date(`${today}T08:05:00`).getTime() }), { at: new Date(`${today}T08:05:00`).getTime() }) },
    { id: "pickup", label: "B · Para recoger", alert: card("today", pkg({ product: "Mochila urbana", status: "out", eta: today, pickup: "Tienda Kiosko Centro", tracking: "4410" })) },
    { id: "near", label: "C · Ya está cerca", alert: card("near", pkg({ product: "Teclado mecánico", status: "out", eta: today, stops: 3, minutes: 25, tracking: "5208", updatedAt: new Date(`${today}T13:15:00`).getTime() })) },
    { id: "closer", label: "C · De 3 a 2 paradas", alert: card("near", pkg({ product: "Teclado mecánico", status: "out", eta: today, stops: 2, minutes: 15, tracking: "5208" }), { previousStops: 3 }) },
    { id: "minutes", label: "C · A 10 minutos (WhatsApp)", alert: card("near", pkg({ product: "Lámpara de escritorio", status: "out", eta: today, minutes: 10, near: true, carrier: "Ruta Veloz", tracking: "4410" })) },
    { id: "close", label: "C · Está cerca, antes de las 9:10 (WhatsApp)", alert: card("near", pkg({ product: "Mochila urbana", status: "out", eta: today, near: true, window: { from: null, to: "21:10" }, tracking: null })) },
    // Como la saca el dock: se queda hasta cerrarla o hasta que se entregue (sin la barra del tiempo, con su botón de cerrar)
    { id: "door", label: "C · En tu puerta, con la clave (WhatsApp)", alert: card("near", pkg({ product: "Lámpara de escritorio", status: "out", eta: today, near: true, door: true, deliveryKey: "LIMA", attended: true, tracking: null }), { sticky: true, interactive: true, tuck: false }) },
    { id: "route", label: "B · Comenzamos el recorrido, con la clave (WhatsApp)", alert: card("today", pkg({ product: "Teclado mecánico", status: "out", eta: today, deliveryKey: "PERA", attended: true, carrier: null, tracking: null })) },
    { id: "delivered", label: "D · Entregado", alert: card("delivered", pkg({ product: "Teclado mecánico", status: "delivered", eta: today, receivedBy: "Recepción", tracking: "5208", updatedAt: new Date(`${today}T13:42:00`).getTime() })) },
    { id: "problem", label: "E · No se pudo entregar", alert: card("problem", pkg({ status: "problem", problem: "failed", reason: "Domicilio cerrado", eta: addDays(today, 1), tracking: null, updatedAt: new Date(`${today}T16:30:00`).getTime() })) },
    { id: "canceled", label: "E · Cancelado", alert: card("problem", pkg({ product: "Funda para celular", status: "canceled", eta: null, tracking: null })) },
    { id: "summary", label: "F · Varios paquetes", alert: card("summary", several[0], { list: several, counts: { active: 3, today: 2, total: 3 } }) },
    { id: "saved", label: "Guardar en el dock", alert: card("transit", pkg({}), { tuck: true }), tuck: "saved" },
    { id: "snooze", label: "Recordar mañana", alert: card("problem", pkg({ status: "problem", problem: "failed", reason: "Domicilio cerrado", eta: addDays(today, 1), tracking: null })), tuck: "snooze" },
];

function Demo({ example }: { example: (typeof EXAMPLES)[number] }) {
    const [tucked, setTucked] = useState<"saved" | "snooze" | null>(null);
    useEffect(() => {
        if (!example.tuck) return;
        const timer = setTimeout(() => setTucked(example.tuck!), 1600);
        return () => clearTimeout(timer);
    }, [example.tuck]);
    return (
        <div className="relative flex items-center justify-center" style={{ width: 520, height: 520 }}>
            <PackageCard alert={example.alert} tucked={tucked !== null} onAction={(a) => a === "snooze" && setTucked("snooze")} />
            <AnimatePresence>{tucked && <PackagePill alert={example.alert} snoozed={tucked === "snooze"} />}</AnimatePresence>
        </div>
    );
}

function Solo({ id, auto }: { id: string; auto: boolean }) {
    const [mounted, setMounted] = useState(auto);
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
                <h1 className="text-lg font-semibold">Paquetes · tarjetas y animaciones</h1>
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

/** Paquetes de ejemplo, como si hubieran llegado sus correos */
function samplePackages(): TrackedPackage[] {
    const now = Date.now();
    const emails: [string, string, string, number, string][] = [
        ["Tu paquete ya está cerca", "Producto: Teclado mecánico · Tu paquete está a 3 paradas. · Número de seguimiento: •5208", "mercadolibre.com.mx", 40, "a1"],
        ['Enviado: "Lámpara de escritorio LED"', "Tu paquete va en camino. · Llega hoy entre las 2:00 p. m. y las 6:00 p. m. · Paquetería: Estafeta · Número de rastreo: •7731", "amazon.com.mx", 180, "b2"],
        ["Tu paquete va en camino", "Producto: Mochila urbana antirrobo · Llega el lunes 28 de diciembre. · Envío con Mercado Envíos", "mercadolibre.com.mx", 600, "c3"],
        ["No pudimos entregar tu paquete", "Producto: Audífonos inalámbricos · Motivo: Domicilio cerrado. · Haremos un nuevo intento mañana.", "mercadolibre.com.mx", 300, "d4"],
        ['Entregado: "Cable USB-C trenzado 2 m"', "Tu paquete fue entregado. · Se entregó en la puerta principal.", "amazon.com.mx", 1500, "e5"],
    ];
    let list: TrackedPackage[] = [];
    for (const [subject, text, domain, minutesAgo, key] of emails) {
        const event = parsePackageEmail({ subject, text, domain, at: now - minutesAgo * 60_000, key });
        if (event) list = applyPackageEvent(list, event);
    }
    return list.map((p) => ({ ...p, announced: stateKey(p) }));
}

function SettingsPreview() {
    useThemeVars();
    useEffect(() => {
        usePackagesStore.setState({ packages: samplePackages() });
    }, []);
    return (
        <main className="min-h-screen bg-[#0b0b0f] p-6 font-sans text-pill-fg">
            <div className="mx-auto flex w-[600px] flex-col gap-6">
                <div className="flex justify-end gap-2">
                    <PackagesWidget />
                </div>
                <div className="rounded-2xl p-5" style={{ background: "var(--panel-bg)" }}>
                    <PackagesSection />
                </div>
            </div>
        </main>
    );
}

const params = new URLSearchParams(location.search);
const solo = params.get("solo");
document.body.style.overflow = "auto";
createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <MotionConfig reducedMotion="user">{params.has("settings") ? <SettingsPreview /> : solo ? <Solo id={solo} auto={params.has("auto")} /> : <Gallery />}</MotionConfig>
    </StrictMode>,
);
