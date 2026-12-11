import { useEffect, useMemo, useState } from "react";
import { IslandBoundary } from "@/components/IslandBoundary";
import { useOpenWindows } from "@/hooks/useOpenWindows";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useThemeVars } from "@/hooks/useThemeVars";
import { currentLabel } from "@/lib/tauri-bridge";
import { useAppsStore } from "@/stores/apps.store";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { AppBar, type TaskbarSystem } from "@/widgets/taskbar/AppBar";
import { barThickness } from "@/widgets/taskbar/bar-size";
import type { BatteryState } from "@/types/taskbar";

// Lo que la barra lee y cambia en el dock: apps fijadas y su aspecto, tema, avisos y No molestar
const SYNCED = [useAppsStore, useSettingsStore, useThemeStore, useDndStore, useNotificationStore] as const;

const openPanel = (section?: string) => window.dockApi?.taskbar?.openPanel(section);
const taskbar = () => window.dockApi?.taskbar;

const BATTERY_POLL_MS = 30_000;

// Esta ventana: la barra principal ("taskbar") o la de otro monitor
const LABEL = currentLabel();
// Win+1…9 los atiende solo la principal (si no, cada barra abriría la app)
const onNumber = LABEL === "taskbar" ? (cb: (index: number, shift: boolean) => void) => taskbar()?.onNumber(cb) ?? (() => {}) : undefined;

// Arrastrar una fijada: se ve al momento aquí y el dock (el que guarda) la cambia de verdad
const reorderPins = (ids: string[]) => {
    useAppsStore.getState().reorder(ids);
    taskbar()?.reorderPins(ids);
};

/** Carga de la batería, cada 30 s (null mientras no se sepa) */
function useBattery(on: boolean) {
    const [battery, setBattery] = useState<BatteryState | null>(null);
    useEffect(() => {
        if (!on) return;
        let alive = true;
        const read = () => void taskbar()?.battery().then((b) => alive && setBattery(b), () => {});
        read();
        const timer = setInterval(read, BATTERY_POLL_MS);
        return () => {
            alive = false;
            clearInterval(timer);
        };
    }, [on]);
    return on ? battery : null;
}

/**
 * Ventana de la barra de tareas propia (src-tauri/src/taskbar.rs): la barra de apps del dock
 * pegada al borde elegido de su monitor. Transparente salvo la barra, como el dock.
 */
export function TaskbarApp() {
    useThemeVars();
    useSystemAccent();
    useStoreSync(SYNCED);
    const { state } = useTaskbar();
    const windows = useOpenWindows();
    const { visible, size, autoHide, battery: showBattery } = useAppsStore((s) => s.settings);
    const battery = useBattery(visible && showBattery);

    const system = useMemo<TaskbarSystem>(
        () => ({
            onStart: () => taskbar()?.press("start"),
            onSearch: () => taskbar()?.press("search"),
            onDesktop: () => taskbar()?.press("desktop"),
            onTray: () => taskbar()?.peek("tray"),
            onClock: () => taskbar()?.peek("clock"),
            onBattery: () => window.dockApi?.openSettings("battery"),
            battery,
            onNumber,
        }),
        [battery]
    );

    // Lo que hay que reservar para que las ventanas maximizadas no se metan debajo
    useEffect(() => {
        window.dockApi?.taskbar?.reserve(visible && !autoHide ? barThickness(size) : 0);
    }, [visible, size, autoHide]);

    if (!state) return null;
    const covered = state.covered.includes(LABEL);

    return (
        <div className="flex h-screen w-screen">
            <IslandBoundary name="taskbar">
                <AppBar edge={state.settings.edge} align={state.settings.align} className="size-full" openPanel={openPanel} windows={windows} system={system} onReorder={reorderPins} covered={covered} />
            </IslandBoundary>
        </div>
    );
}
