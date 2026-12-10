import { useEffect } from "react";
import { IslandBoundary } from "@/components/IslandBoundary";
import { useOpenWindows } from "@/hooks/useOpenWindows";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useThemeVars } from "@/hooks/useThemeVars";
import { useAppsStore } from "@/stores/apps.store";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { AppBar } from "@/widgets/taskbar/AppBar";
import { barThickness } from "@/widgets/taskbar/bar-size";

// Lo que la barra lee y cambia en el dock: apps fijadas y su aspecto, tema, avisos y No molestar
const SYNCED = [useAppsStore, useSettingsStore, useThemeStore, useDndStore, useNotificationStore] as const;

const openPanel = (section?: string) => window.dockApi?.taskbar?.openPanel(section);
const openStart = () => window.dockApi?.taskbar?.openStart();
const openTray = () => window.dockApi?.taskbar?.openTray();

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
    const { visible, size, autoHide } = useAppsStore((s) => s.settings);

    // Lo que hay que reservar para que las ventanas maximizadas no se metan debajo
    useEffect(() => {
        window.dockApi?.taskbar?.reserve(visible && !autoHide ? barThickness(size) : 0);
    }, [visible, size, autoHide]);

    if (!state) return null;

    return (
        <div className="flex h-screen w-screen">
            <IslandBoundary name="taskbar">
                <AppBar edge={state.settings.edge} align={state.settings.align} className="size-full" openPanel={openPanel} windows={windows} onStart={openStart} onTray={openTray} />
            </IslandBoundary>
        </div>
    );
}
