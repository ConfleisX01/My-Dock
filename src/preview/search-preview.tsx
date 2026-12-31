/* eslint-disable react-refresh/only-export-components -- punto de entrada de la vista previa */
// El buscador en el navegador, sin Tauri: `npm run dev` y abrir
// http://127.0.0.1:5173/search-preview.html. No entra en el build de la app (Vite solo compila
// index.html). Apps, archivos y juegos son de ejemplo (search-preview-api.ts) y ninguna acción
// hace nada de verdad. `?theme=light` (u otro tema: glass, neon, sunset...) para verlo con ese tema,
// junto a unas píldoras y una barra de ejemplo con el mismo; `?desk=busy` pone una ventana con texto
// detrás (para ver si se lee con un tema transparente); `?settings`, la página Configuración ›
// Buscador; `?appearance`, Configuración › Apariencia (los temas); `?hue`, el foco Hue conectado y
// encendido (las acciones rápidas). Con `?theme=frost`, el fondo es un paisaje inventado
// (fake-wallpaper.ts). Desde la consola: __type("texto") escribe y __key("Tab") pulsa.
import "./search-preview-api";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "react-aria-components";
import { MotionConfig } from "motion/react";
import { SearchPanel } from "@/components/search/SearchPanel";
import { AppearanceSection } from "@/components/sections/AppearanceSection";
import { SearchSection } from "@/components/sections/SearchSection";
import { useThemeVars } from "@/hooks/useThemeVars";
import { useAppsStore } from "@/stores/apps.store";
import { useHueStore } from "@/stores/hue.store";
import { usePaletteStore } from "@/stores/palette.store";
import { useThemeStore } from "@/stores/theme.store";
import { WALLPAPER_STYLE } from "./fake-wallpaper";
import { PINNED, RECENT } from "./search-preview-api";
import "@/index.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
const settings = params.has("settings");
const appearance = params.has("appearance");
const hue = params.has("hue");
const busy = params.get("desk") === "busy";

// Un escritorio cualquiera detrás (la ventana del dock es transparente)
const DESKTOP = "radial-gradient(120% 90% at 20% 10%, #3b4a6b 0%, #1d2333 45%, #0d0f16 100%)";

const PILL = "pill-surface relative flex h-9 items-center rounded-full border border-(--pill-border) px-3.5 text-[13px] text-(--pill-fg)";

/** Lo que hay en la pantalla con el tema: píldoras arriba y la barra de tareas abajo */
function DockSample() {
    return (
        <div className="pill-scope pointer-events-none">
            <div className="absolute inset-x-3 top-2 flex justify-between">
                <div className="flex gap-2">
                    <span className={PILL}>8:51 p. m.</span>
                    <span className={PILL}>Mié 25 de dic</span>
                    <span className={PILL}>7°</span>
                </div>
                <span className="pill-highlight relative flex h-9 items-center rounded-full border border-(--pill-border) px-3.5 text-[13px] text-(--pill-fg)">Música</span>
            </div>
            <div className="pill-surface absolute bottom-2 left-1/2 flex h-13 -translate-x-1/2 items-center gap-2 rounded-[24px] border border-(--pill-border) px-2.5">
                {["#2b7bd6", "#334155", "#5865f2", "#16a34a", "#e8453c", "#2d2d33"].map((color) => (
                    <span key={color} className="size-9 rounded-[10px]" style={{ background: color }} />
                ))}
            </div>
        </div>
    );
}

/** Una ventana con texto detrás del buscador */
function BusyWindow() {
    return (
        <div className="absolute left-[8%] top-[9%] h-[76%] w-[84%] overflow-hidden rounded-lg bg-[#f3f4f6] p-6 font-mono text-[13px] leading-6 text-[#1f2937]">
            {Array.from({ length: 40 }, (_, i) => (
                <p key={i}>{`${String(i + 1).padStart(3)}  const resultado_${i} = calcular(valor * ${i + 2}) // texto de ejemplo detrás`}</p>
            ))}
        </div>
    );
}

function Preview() {
    useThemeVars();
    const isOpen = usePaletteStore((s) => s.isOpen);

    useEffect(() => {
        if (theme) useThemeStore.getState().applyPreset(theme);
        useAppsStore.setState({ pinned: PINNED });
        usePaletteStore.setState({ recent: RECENT });
        if (hue) {
            useHueStore.setState({
                status: "connected",
                state: {
                    address: null, name: "Lámpara de escritorio", power: true, brightness: 80, mode: "temperature", kelvin: 3000, xy: null,
                    color: "#ffd9a8", effect: null, animation: null, timerEndsAt: null, supportsEffects: false,
                },
            });
        }
        if (!settings && !appearance) usePaletteStore.getState().open();
    }, []);

    if (settings || appearance) {
        return (
            // frost-panel: con Vidrio Esmerilado, como la ventana de Configuración
            <main className="pill-scope frost-panel relative min-h-screen bg-(--panel-bg) p-7 text-pill-fg/80" style={theme === "frost" ? WALLPAPER_STYLE : undefined}>
                <div className="mx-auto max-w-[730px]">{appearance ? <AppearanceSection /> : <SearchSection />}</div>
            </main>
        );
    }
    return (
        <main className="relative h-screen w-screen overflow-hidden font-sans" style={theme === "frost" ? WALLPAPER_STYLE : { background: DESKTOP }}>
            {busy && <BusyWindow />}
            <DockSample />
            {!isOpen && (
                <button
                    type="button"
                    onClick={() => usePaletteStore.getState().open()}
                    className="absolute bottom-5 left-5 rounded-full bg-white/10 px-4 py-2 text-sm text-white hover:bg-white/15"
                >
                    Abrir el buscador
                </button>
            )}
            <SearchPanel />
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
