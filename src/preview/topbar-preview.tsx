/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// La ventana del escritorio en el navegador, sin Tauri: `npm run dev` y abrir
// http://127.0.0.1:5173/topbar-preview.html. No entra en el build de la app. La barra superior
// arriba, los widgets a la derecha y la barra de tareas abajo, como en el monitor principal; el
// teclado, la red, la música, el foco, las ventanas y los avisos son de ejemplo
// (topbar-preview-api.ts). `?theme=frost` (u otro tema) para verla con ese tema; `?panel=quick` (o
// clock, hue, keyboard, stats, tray) la abre con ese menú; `?binmenu`, el menú de la papelera;
// `?covered`, con una ventana encima de los widgets (se esconden); `?settings`, la página
// Configuración › Barra superior (`?settings=bar`: la de la barra de apps); `?notopbar`, sin la
// barra superior.
import { fakeCovering } from "./topbar-preview-api";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { MotionConfig } from "motion/react";
import { BarSection } from "@/components/sections/BarSection";
import { TopBarSection } from "@/components/sections/TopBarSection";
import { DeskApp } from "@/desk/DeskApp";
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

const LABELS: Record<string, string> = {
    quick: "Ajustes rápidos",
    clock: "Calendario y avisos",
    hue: "Foco Hue",
    keyboard: "Teclado",
    stats: "Monitor del sistema",
    tray: "Iconos ocultos",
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
        // El menú pedido, cuando la barra ya está (entra deslizándose)
        if (!panel && !binMenu) return;
        const timer = setTimeout(() => {
            if (panel) document.querySelector<HTMLElement>(`[aria-label*="${LABELS[panel] ?? panel}"]`)?.click();
            if (binMenu) document.querySelector('[aria-label^="Papelera"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        }, 700);
        return () => clearTimeout(timer);
    }, []);

    if (settings) return <SettingsPage />;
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
                {settingsPage === "bar" ? <BarSection /> : <TopBarSection />}
            </div>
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
