import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { AnimatePresence } from "motion/react";
import { useAiScript } from "@/hooks/useAiScript";
import { useMediaBridge } from "@/hooks/useMediaBridge";
import { useBattery, useTrayIcons } from "@/hooks/useSystemFeeds";
import { useNow } from "@/hooks/useNow";
import { runAiScript } from "@/lib/ai-script";
import { financeView, widgetPackages } from "@/lib/desktop-widgets";
import { STATS_MS, STATS_OPEN_MS, TOPBAR_HEIGHTS, type TopBarPanel } from "@/lib/topbar";
import { useAppsStore } from "@/stores/apps.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { AiPanel } from "./AiPanel";
import { Bar, type AiBarState } from "./Bar";
import { ClockPanel } from "./ClockPanel";
import { useBarStats, useCameraReady, useHueLive, useOutsideClick, usePrivacyFeed, useTopBarStatus } from "./hooks";
import { CameraPanel, ExpensesPanel, HuePanel, KeyboardPanel, PackagesPanel, PrivacyPanel, StatsPanel, TrayPanel } from "./ModulePanels";
import { Panel } from "./Panel";
import { QuickPanel } from "./QuickPanel";

/** Ancho de cada menú (el del reloj lleva dos columnas, como en GNOME) */
const WIDTHS: Record<TopBarPanel, number> = {
    clock: 680,
    quick: 380,
    keyboard: 290,
    packages: 340,
    expenses: 320,
    hue: 300,
    camera: 400,
    privacy: 280,
    stats: 280,
    tray: 320,
    ai: 380,
};

const LABELS: Record<TopBarPanel, string> = {
    clock: "Calendario y avisos",
    quick: "Ajustes rápidos",
    keyboard: "Teclado",
    packages: "Paquetes",
    expenses: "Gastos",
    hue: "Foco Hue",
    camera: "Cámara de la entrada",
    privacy: "Micrófono y cámara en uso",
    stats: "Monitor del sistema",
    tray: "Iconos en segundo plano",
    ai: "IA local",
};

/**
 * La barra superior (src-tauri/src/topbar.rs): de lado a lado arriba del monitor principal, como la
 * de Ubuntu, en la ventana del escritorio (src/desk/DeskApp.tsx). Ocupa su parte de esa ventana: la
 * barra y, debajo, sitio para el menú que tenga abierto. Transparente salvo esos dos. Lo que enseña
 * lo guarda el dock (esta página no escribe nada: lo que cambia se lo pide al dock, como descartar
 * un aviso)
 */
export function TopBar() {
    useMediaBridge();
    usePrivacyFeed();
    const settings = useSettingsStore((s) => s.topBar);
    const height = TOPBAR_HEIGHTS[settings.size];
    const status = useTopBarStatus();
    const [panel, setPanel] = useState<{ id: TopBarPanel; x: number } | null>(null);
    const close = useCallback(() => setPanel(null), []);
    useOutsideClick(panel !== null, close);
    useBarStats(settings.stats, panel?.id === "stats" ? STATS_OPEN_MS : STATS_MS);
    useHueLive(settings.hue);
    const cameraReady = useCameraReady(settings.camera, panel?.id);
    // La bandeja de Windows y la batería: bajo esta barra, la barra de tareas no las lee (no las
    // enseña). La batería, con su interruptor de la barra de apps: uno para las dos barras
    const tray = useTrayIcons(settings.tray);
    const battery = useBattery(useAppsStore((s) => s.settings.battery));
    // La IA local: su script y lo que terminó sin que vieras su menú (al cerrarlo, ya lo viste)
    const aiOn = settings.ai && !!window.dockApi?.aiScript;
    const ai = useAiScript(aiOn);
    const aiOpen = panel?.id === "ai";
    const [aiSeenAt, setAiSeenAt] = useState(() => Date.now());
    useEffect(() => {
        if (aiOpen) return () => setAiSeenAt(Date.now());
    }, [aiOpen]);

    const now = useNow(settings.seconds ? "second" : "minute");
    const minute = useNow("minute").getTime();
    const packages = usePackagesStore((s) => s.packages);
    const entries = useExpensesStore((s) => s.entries);
    const budgets = useExpensesStore((s) => s.budgets);
    const startDay = useExpensesStore((s) => s.settings.startDay);
    const usdRate = useExpensesStore((s) => s.settings.usdRate);
    const subscriptions = useSubscriptionsStore((s) => s.subscriptions);
    const notifications = useNotificationStore((s) => s.notifications.length);
    const shown = useMemo(() => widgetPackages(packages, minute), [packages, minute]);
    const finance = useMemo(() => financeView({ entries, budgets, startDay, usdRate, subscriptions, now: minute }), [entries, budgets, startDay, usdRate, subscriptions, minute]);

    // Lo que se reserva para que las ventanas maximizadas queden debajo
    useEffect(() => {
        window.dockApi?.topbar?.reserve(height);
    }, [height]);
    // El volumen para su icono (luego llega solo al cambiar)
    useEffect(() => window.dockApi?.mediaCommand("volume-get"), []);

    const toggle = useCallback((id: TopBarPanel, anchor: HTMLElement) => {
        const rect = anchor.getBoundingClientRect();
        setPanel((p) => (p?.id === id ? null : { id, x: rect.left + rect.width / 2 }));
    }, []);

    // La chispa: le pregunta ya con el último modo y abre su menú para ver cómo va (si falta algo, el
    // menú dice qué)
    const { state: aiState, apply: applyAi } = ai;
    const askAi = useCallback((anchor: HTMLElement) => {
        const rect = anchor.getBoundingClientRect();
        setPanel({ id: "ai", x: rect.left + rect.width / 2 });
        void runAiScript(aiState, aiState?.mode ?? "sugerencia").then(applyAi);
    }, [aiState, applyAi]);
    const lastRun = aiState?.run;
    const aiFresh = !aiOpen && lastRun?.finishedAt && lastRun.finishedAt > aiSeenAt && lastRun.outcome !== "stopped" ? (lastRun.outcome === "ok" ? "ok" : "error") : null;
    const aiBar: AiBarState | null = aiOn ? { state: aiState, fresh: aiFresh, onAsk: askAi } : null;

    const content = (id: TopBarPanel) => {
        switch (id) {
            case "clock":
                return <ClockPanel now={now} onClose={close} />;
            case "quick":
                return <QuickPanel network={status?.network ?? null} onClose={close} />;
            case "keyboard":
                return status ? <KeyboardPanel keyboard={status.keyboard} onClose={close} /> : null;
            case "packages":
                return <PackagesPanel shown={shown} now={minute} onClose={close} />;
            case "expenses":
                return <ExpensesPanel view={finance} />;
            case "hue":
                return <HuePanel />;
            case "camera":
                return <CameraPanel />;
            case "privacy":
                return <PrivacyPanel onClose={close} />;
            case "stats":
                return <StatsPanel />;
            case "ai":
                return <AiPanel state={aiState} onState={applyAi} onClose={close} />;
            case "tray":
                return (
                    <TrayPanel
                        icons={tray.icons ?? []}
                        onClick={(key, click) => {
                            close();
                            tray.click(key, click);
                        }}
                        onWindows={() => {
                            close();
                            window.dockApi?.taskbar?.peek("tray");
                        }}
                    />
                );
        }
    };

    return (
        <div className="relative size-full" style={{ "--bar-h": `${height}px` } as CSSProperties}>
            <Bar
                height={height}
                settings={settings}
                status={status}
                open={panel?.id ?? null}
                onToggle={toggle}
                now={now}
                packages={shown}
                finance={finance}
                cameraReady={cameraReady}
                notifications={notifications}
                tray={tray.icons}
                onTrayClick={tray.click}
                battery={battery}
                ai={aiBar}
            />
            <AnimatePresence>
                {panel && (
                    <Panel key={panel.id} x={panel.x} top={height + 6} width={WIDTHS[panel.id]} label={LABELS[panel.id]}>
                        {content(panel.id)}
                    </Panel>
                )}
            </AnimatePresence>
        </div>
    );
}
