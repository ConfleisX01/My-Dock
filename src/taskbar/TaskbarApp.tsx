import { useEffect, useMemo, useRef, useState } from "react";
import { IslandBoundary } from "@/components/IslandBoundary";
import { useOpenWindows } from "@/hooks/useOpenWindows";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useBattery, useRecycleBin, useTrayIcons } from "@/hooks/useSystemFeeds";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useTopBar } from "@/hooks/useTopBar";
import { useThemeVars } from "@/hooks/useThemeVars";
import { emitPointer } from "@/lib/pointer-out";
import { currentLabel } from "@/lib/tauri-bridge";
import { useAppsStore } from "@/stores/apps.store";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { AppBar, type TaskbarSystem } from "@/widgets/taskbar/AppBar";
import { barThickness } from "@/widgets/taskbar/bar-size";
import type { DropTarget } from "@/types/taskbar";
import type { OpenWindow } from "@/types/apps";

// Lo que la barra lee y cambia en el dock: apps fijadas y su aspecto, tema, avisos y No molestar
const SYNCED = [useAppsStore, useSettingsStore, useThemeStore, useDndStore, useNotificationStore] as const;

const openPanel = (section?: string) => window.dockApi?.taskbar?.openPanel(section);
const taskbar = () => window.dockApi?.taskbar;

// Esta ventana: la del escritorio ("desk": la barra principal, en el monitor principal), la barra
// principal en su ventana ("taskbar", en otro monitor) o la de otro monitor
const LABEL = currentLabel();
const MAIN = LABEL === "taskbar" || LABEL === "desk";
// Win+1…9 los atiende solo la principal (si no, cada barra abriría la app)
const onNumber = MAIN ? (cb: (index: number, shift: boolean) => void) => taskbar()?.onNumber(cb) ?? (() => {}) : undefined;
// Las de los demás monitores llevan el suyo en la etiqueta ("taskbar-<id>")
const OWN_MONITOR = LABEL.startsWith("taskbar-") ? Number(LABEL.slice("taskbar-".length)) : null;

// Arrastrar una fijada: se ve al momento aquí y el dock (el que guarda) la cambia de verdad
const reorderPins = (ids: string[]) => {
    useAppsStore.getState().reorder(ids);
    taskbar()?.reorderPins(ids);
};

const SPRING_MS = 600; // un arrastre quieto sobre una app abierta trae su ventana

/** Lo que hay bajo el punto: "pin:<id>", "group:<id>", "bar" (la barra fuera de los iconos) o null */
const dropAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;

/** De "pin:<id>" / "group:<id>" a lo que entiende Rust */
function dropTarget(key: string): DropTarget | null {
    if (key.startsWith("group:")) return { group: key.slice(6) };
    if (!key.startsWith("pin:")) return null;
    const app = useAppsStore.getState().pinned.find((a) => a.id === key.slice(4));
    return app ? { kind: app.kind, target: app.target } : null;
}

/** Ventanas de lo que hay bajo el arrastre */
function windowsOf(key: string, windows: OpenWindow[]) {
    if (key.startsWith("group:")) return windows.filter((w) => !w.pinned && w.group === key.slice(6));
    const app = useAppsStore.getState().pinned.find((a) => a.id === key.slice(4));
    return app ? windows.filter((w) => w.pinned?.toLowerCase() === app.target.toLowerCase()) : [];
}

/**
 * Archivos arrastrados sobre la barra: sobre un icono se abren con esa app (si está abierta y el
 * arrastre se queda quieto, su ventana viene al frente para soltarlos dentro); en la barra fuera
 * de los iconos, los programas y accesos directos se fijan.
 */
function useFileDrop(windows: OpenWindow[]) {
    const [over, setOver] = useState<string | null>(null);
    const latest = useRef(windows);
    useEffect(() => {
        latest.current = windows;
    });

    useEffect(() => {
        const api = taskbar();
        if (!api?.onFileDrag) return;
        let current: string | null = null;
        let spring: ReturnType<typeof setTimeout> | undefined;
        const set = (key: string | null) => {
            if (key === current) return;
            current = key;
            setOver(key);
            clearTimeout(spring);
            if (!key || key === "bar") return;
            spring = setTimeout(() => {
                const win = windowsOf(key, latest.current);
                // La activa ya está delante (activarla otra vez la minimizaría)
                if (win.length && !win.some((w) => w.active)) void window.dockApi?.windowAction?.("activate", win[0].hwnd);
            }, SPRING_MS);
        };
        const off = api.onFileDrag((e) => {
            if (e.type === "enter" || e.type === "over") {
                set(dropAt(e.x, e.y));
                return;
            }
            const key = e.type === "drop" ? (dropAt(e.x, e.y) ?? current) : null;
            set(null);
            if (!key || !e.paths.length) return;
            if (key === "bar") {
                void api.pinFiles(e.paths);
                return;
            }
            const target = dropTarget(key);
            if (target) void api.openFiles(target, e.paths);
        });
        return () => {
            clearTimeout(spring);
            off();
        };
    }, []);

    return over;
}

/**
 * La barra de tareas propia (src-tauri/src/taskbar.rs): la barra de apps del dock pegada al borde
 * elegido de su monitor. Ocupa lo que le den: su ventana (TaskbarApp) o su parte de la del
 * escritorio (src/desk/DeskApp.tsx). Transparente salvo la barra, como el dock.
 */
export function Taskbar() {
    const { state } = useTaskbar();
    const { state: topBar } = useTopBar();
    const windows = useOpenWindows();
    const { visible, size, autoHide, battery: showBattery, tray: showTray, trash: showTrash, shape } = useAppsStore((s) => s.settings);
    const dropOver = useFileDrop(windows);
    // La barra superior en el mismo monitor: la barra no repite su reloj ni Actividades, y la
    // bandeja, la batería y la configuración pasan arriba (allí se leen; aquí ya no)
    const monitor = MAIN ? (state?.currentId ?? null) : OWN_MONITOR;
    const topBarHere = monitor !== null && topBar?.currentId === monitor;
    const battery = useBattery(visible && showBattery && !topBarHere);
    const tray = useTrayIcons(visible && showTray && !topBarHere);
    const recycleBin = useRecycleBin(visible && showTrash);

    const system = useMemo<TaskbarSystem>(
        () => ({
            onStart: () => taskbar()?.press("start"),
            onSearch: () => taskbar()?.press("search"),
            onDesktop: () => taskbar()?.press("desktop"),
            onTray: () => taskbar()?.peek("tray"),
            onClock: () => taskbar()?.peek("clock"),
            onBattery: () => window.dockApi?.openSettings("battery"),
            onRecycleBin: (what) => void window.dockApi?.search?.system(what === "open" ? "recycle-bin" : "empty-bin"),
            battery,
            recycleBin,
            trayIcons: tray.icons,
            onTrayClick: tray.click,
            onNumber,
            topBarHere,
        }),
        [battery, recycleBin, tray.icons, tray.click, topBarHere]
    );

    // Rust avisa de que el puntero entró en la barra o salió: lo escuchan la barra, sus menús y las vistas previas
    useEffect(() => taskbar()?.onPointer?.(emitPointer), []);

    // Lo que hay que reservar para que las ventanas maximizadas no se metan debajo
    useEffect(() => {
        window.dockApi?.taskbar?.reserve(visible && !autoHide ? barThickness(size, shape) : 0);
    }, [visible, size, autoHide, shape]);

    if (!state) return null;
    const covered = state.covered.includes(LABEL);

    return (
        <div className="flex size-full">
            <IslandBoundary name="taskbar">
                <AppBar edge={state.settings.edge} align={state.settings.align} className="size-full" openPanel={openPanel} windows={windows} system={system} onReorder={reorderPins} covered={covered} dropOver={dropOver} />
            </IslandBoundary>
        </div>
    );
}

/** La ventana de una barra de tareas: la de otro monitor (o la principal, si no va en el principal) */
export function TaskbarApp() {
    useThemeVars();
    useSystemAccent();
    useStoreSync(SYNCED);
    return (
        <div className="h-screen w-screen">
            <Taskbar />
        </div>
    );
}
