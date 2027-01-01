/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// La ventana del escritorio en el navegador, sin Tauri: `npm run dev` y abrir
// http://127.0.0.1:5173/topbar-preview.html. No entra en el build de la app. La barra superior
// arriba, los widgets a la derecha y la barra de tareas abajo, como en el monitor principal; el
// teclado, la red, la música, el foco, las ventanas y los avisos son de ejemplo
// (topbar-preview-api.ts). `?theme=frost` (u otro tema) para verla con ese tema; `?panel=quick` (o
// clock, hue, keyboard, stats, tray, ai) la abre con ese menú (el de la IA, con `&aion` para la API
// encendida y `&ai=` setup, nopython, running o error); `?binmenu`, el menú de la papelera;
// `?covered`, con una ventana encima de los widgets (se esconden); `?settings`, la página
// Configuración › Barra superior (`?settings=bar`: la de la barra de apps; `=screensaver`,
// `=ai-api` y `=ai-notifications`, las nuevas); `?notopbar`, sin la barra superior; `?search`, con
// el buscador abierto (la tecla Windows); `?saver` (y `&secondary`), el salvapantallas; `?aicard=`
// y una categoría (finanzas, paquetes…), la tarjeta de un aviso de la IA.
import { fakeCovering } from "./topbar-preview-api";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { MotionConfig } from "motion/react";
import { AnimatePresence } from "motion/react";
import { AiCard } from "@/alert/AiCard";
import { AiApiSection } from "@/components/sections/AiApiSection";
import { AiNotificationsSection } from "@/components/sections/AiNotificationsSection";
import { BarSection } from "@/components/sections/BarSection";
import { ScreensaverSection } from "@/components/sections/ScreensaverSection";
import { TopBarSection } from "@/components/sections/TopBarSection";
import { DeskApp } from "@/desk/DeskApp";
import { AI_EXAMPLES, testNotification } from "@/lib/ai-notifications";
import { SaverApp } from "@/saver/SaverApp";
import { usePackagesStore } from "@/stores/packages.store";
import { usePaletteStore } from "@/stores/palette.store";
import { useTimerStore } from "@/stores/timer.store";
import { useCalendarStore } from "@/stores/calendar.store";
import { isoDate } from "@/lib/subscriptions";
import { useExpensesStore } from "@/stores/expenses.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { useTodoStore } from "@/stores/todo.store";
import { useThemeVars } from "@/hooks/useThemeVars";
import { useAppsStore } from "@/stores/apps.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { FAKE_PINNED } from "./fake-icons";
import { WALLPAPER_STYLE } from "./fake-wallpaper";
import "@/index.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
const panel = params.get("panel");
const settings = params.has("settings");
const settingsPage = params.get("settings");
const binMenu = params.has("binmenu");
const search = params.has("search");
const saver = params.has("saver");
const aiCard = params.get("aicard");

const LABELS: Record<string, string> = {
    quick: "Ajustes rápidos",
    clock: "Calendario y avisos",
    hue: "Foco Hue",
    keyboard: "Teclado",
    stats: "Monitor del sistema",
    tray: "Iconos en segundo plano",
    ai: "El menú de la IA local",
};

function Preview() {
    useEffect(() => {
        if (theme) useThemeStore.getState().applyPreset(theme);
        useSettingsStore.getState().setDesktopWidgets({ enabled: true });
        useAppsStore.setState({ pinned: FAKE_PINNED });
        const now = Date.now();
        useNotificationStore.setState({
            notifications: [
                { id: "n1", title: "Carlos Ruiz", source: "Mensajes", message: "¿Nos vemos a las 6 en Calle Ejemplo 12?", receivedAt: now - 4 * 60_000 },
                { id: "n2", title: "Envíos Colibrí", source: "Correo", message: "Tu «Mochila urbana» llega hoy", receivedAt: now - 52 * 60_000 },
            ],
        });
        if (saver) {
            // Lo que llegó mientras no estabas, un Pomodoro en marcha, un evento y un paquete de hoy (todo inventado)
            const later = now + 60_000;
            useNotificationStore.setState({
                notifications: [
                    { id: "s1", title: "Ana", source: "Mensajes", message: "¿Comemos mañana?", receivedAt: later },
                    { id: "s2", title: "Carlos Ruiz", source: "Mensajes", message: "Ya llegué", receivedAt: later },
                    { id: "s3", title: "Envíos Colibrí", source: "Correo", message: "Tu «Lámpara De Escritorio» va en camino", receivedAt: later },
                ],
            });
            useTimerStore.setState({ status: "running", phase: "focus", pomodoro: true, durationMs: 25 * 60_000, endsAt: now + 12 * 60_000 + 30_000, remainingMs: 0 });
            useCalendarStore.setState({ events: [{ id: "e1", title: "Revisión con Carlos Ruiz", start: now + 80 * 60_000, end: now + 110 * 60_000, allDay: false }] });
            const today = isoDate(new Date(now));
            usePackagesStore.setState({
                packages: [{
                    id: "test-saver", store: "mercadolibre", storeName: "Mercado Libre", domain: "mercadolibre.com.mx", keys: [], product: "Lámpara De Escritorio", items: 1,
                    status: "shipped", problem: null, reason: null, eta: today, etaFrom: null, window: { from: "14:00", to: "18:00" }, carrier: "Envíos Colibrí",
                    tracking: null, receivedBy: null, stops: null, minutes: null, attended: false, pickup: null, createdAt: now, updatedAt: now, deliveredAt: null,
                    announced: null, morning: null, shownStops: null, snoozedUntil: null, archived: false,
                }],
            });
        }
        if (settingsPage === "ai-api") {
            // Para «Lo que ve la IA»: gastos, un cobro, un paquete y una tarea inventados (y un comercio con un enlace
            // y un teléfono, que no deben salir)
            const day = 86_400_000;
            useExpensesStore.setState({
                entries: [
                    { id: "x1", at: now - 2 * 3_600_000, amount: 185, currency: "MXN", flow: "out", kind: "purchase", account: "nu", merchant: "Kiosko", note: null, category: "food", skip: null, detail: "Tarjeta •0000", text: null, source: null },
                    { id: "x2", at: now - day, amount: 640, currency: "MXN", flow: "out", kind: "purchase", account: "klar", merchant: "Tienda https://ejemplo.mx/pago 5512345678", note: null, category: "shopping", skip: null, detail: null, text: null, source: null },
                    { id: "x3", at: now - 3 * day, amount: 12000, currency: "MXN", flow: "in", kind: "received", account: "nu", merchant: "Ana", note: null, category: "income", skip: null, detail: null, text: null, source: null },
                ],
                budgets: { total: 9000, food: 3000 },
            });
            useSubscriptionsStore.setState({
                subscriptions: [{ id: "sub1", name: "Música+", amount: 129, currency: "MXN", cycle: "monthly", nextCharge: isoDate(new Date(now + 2 * day)), color: "#7c3aed", icon: "music", remindDays: 2, notified: [], card: "Tarjeta de crédito Nu •0000" }],
            });
            useTodoStore.setState({ tasks: [{ id: "t1", title: "Preparar la revisión", done: false, createdAt: now - day }] });
        }
        if (search) setTimeout(() => usePaletteStore.getState().open(), 500);
        // El menú pedido, cuando la barra ya está (entra deslizándose)
        if (!panel && !binMenu) return;
        const timer = setTimeout(() => {
            if (panel) document.querySelector<HTMLElement>(`button[aria-label*="${LABELS[panel] ?? panel}"]`)?.click();
            if (binMenu) document.querySelector('[aria-label^="Papelera"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        }, 700);
        return () => clearTimeout(timer);
    }, []);

    if (settings) return <SettingsPage />;
    if (saver) return <SaverApp />;
    if (aiCard) return <AiCardPage category={aiCard} />;
    return (
        <main className="relative h-screen w-screen overflow-hidden font-sans" style={WALLPAPER_STYLE}>
            {/* La ventana de mentira de ?covered, debajo de la del escritorio (que va siempre encima) */}
            {fakeCovering().map((w) => (
                <div
                    key={`${w.x}-${w.y}`}
                    className="absolute overflow-hidden rounded-lg border border-white/15 bg-neutral-800 shadow-2xl"
                    style={{ left: w.x, top: w.y, width: w.width, height: w.height }}
                >
                    <div className="flex h-8 items-center bg-neutral-700 px-3 text-xs text-white/80">Notas del viaje · Bloc de notas</div>
                </div>
            ))}
            <DeskApp />
        </main>
    );
}

/** Configuración › Barra superior (o la barra de apps), con el tema (la barra lo publica ella misma) */
function SettingsPage() {
    useThemeVars();
    return (
        <main className="pill-scope frost-panel relative min-h-screen bg-(--panel-bg) p-7 text-pill-fg/80">
            <div className="mx-auto max-w-[730px]">
                {settingsPage === "bar" ? <BarSection />
                    : settingsPage === "screensaver" ? <ScreensaverSection />
                    : settingsPage === "ai-api" ? <AiApiSection />
                    : settingsPage === "ai-notifications" ? <AiNotificationsSection />
                    : <TopBarSection />}
            </div>
        </main>
    );
}

/** La tarjeta de un aviso de la IA, en el centro (como en la ventana de las tarjetas) */
function AiCardPage({ category }: { category: string }) {
    const example = AI_EXAMPLES.find((e) => e.category === category) ?? AI_EXAMPLES[0];
    const notification = { ...testNotification({ ...example, model: "qwen3.5:9b" }), test: params.has("test") };
    return (
        <main className="flex h-screen w-screen items-center justify-center font-sans" style={WALLPAPER_STYLE}>
            <AnimatePresence>
                <AiCard alert={{ type: "ai", notification, durationMs: 12_000, interactive: Boolean(example.action) }} onAction={() => {}} />
            </AnimatePresence>
        </main>
    );
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <I18nProvider locale="es-MX">
            <MotionConfig reducedMotion="user">
                <Preview />
            </MotionConfig>
        </I18nProvider>
    </StrictMode>
);
