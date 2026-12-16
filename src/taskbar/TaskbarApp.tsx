import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IslandBoundary } from "@/components/IslandBoundary";
import { useOpenWindows } from "@/hooks/useOpenWindows";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useTaskbar } from "@/hooks/useTaskbar";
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
import type { BatteryState, DropTarget, TrayClick, TrayIconInfo } from "@/types/taskbar";
import type { OpenWindow } from "@/types/apps";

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

const TRAY_POLL_MS = 2000;
// Sin iconos que leer (Windows 11 no tiene esas barras): se sigue mirando, pero de tarde en tarde
const TRAY_EMPTY_POLL_MS = 30_000;
const TRAY_AFTER_CLICK_MS = 600; // un clic suele cambiar el icono o su texto

/**
 * Llama a `read` ahora y luego cada `every()` ms (se vuelve a preguntar tras cada lectura). Con la
 * ventana escondida (la barra apartada hasta cerrarse) se para y al volver lee al momento.
 */
function usePolling(on: boolean, read: (alive: () => boolean) => Promise<unknown> | void, every: () => number, deps: readonly unknown[]) {
    useEffect(() => {
        if (!on) return;
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // Una sola lectura a la vez: si la ventana se esconde y vuelve a verse mientras una sigue en
        // curso, sin esto quedaban dos cadenas de lecturas (y se leía el doble de veces)
        let reading = false;
        let again = false;
        const tick = async () => {
            clearTimeout(timer);
            if (!alive || document.hidden) return;
            if (reading) {
                again = true; // al terminar la de ahora se vuelve a leer al momento
                return;
            }
            reading = true;
            try {
                await read(() => alive);
            } finally {
                reading = false;
            }
            if (!alive || document.hidden) return;
            if (again) {
                again = false;
                void tick();
                return;
            }
            timer = setTimeout(tick, every());
        };
        const onVisibility = () => {
            if (!document.hidden) void tick();
            else clearTimeout(timer);
        };
        document.addEventListener("visibilitychange", onVisibility);
        void tick();
        return () => {
            alive = false;
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", onVisibility);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [on, ...deps]);
}

// Sin cambios, la misma lista: la barra no se vuelve a pintar cada 2 s
const sameIcons = (a: TrayIconInfo[] | null, b: TrayIconInfo[]) =>
    (a ?? []).length === b.length &&
    (a ?? []).every((x, i) => x.key === b[i].key && x.tip === b[i].tip && x.icon === b[i].icon && x.hidden === b[i].hidden);

/** Iconos de la bandeja de Windows, cada 2 s (null: no se pueden leer, p. ej. en Windows 11) */
function useTrayIcons(on: boolean) {
    const [icons, setIcons] = useState<TrayIconInfo[] | null>(null);
    const [nudge, setNudge] = useState(0);
    const empty = useRef(false);
    usePolling(
        on,
        (alive) =>
            taskbar()
                ?.trayIcons()
                .then((list) => {
                    empty.current = list.length === 0;
                    if (alive()) setIcons((prev) => (sameIcons(prev, list) ? prev : list.length ? list : null));
                }, () => {}),
        () => (empty.current ? TRAY_EMPTY_POLL_MS : TRAY_POLL_MS),
        [nudge]
    );
    const click = useCallback((key: string, c: TrayClick) => {
        void taskbar()?.trayClick(key, c);
        setTimeout(() => setNudge((n) => n + 1), TRAY_AFTER_CLICK_MS);
    }, []);
    return { icons: on ? icons : null, click };
}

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

/** Carga de la batería, cada 30 s (null mientras no se sepa) */
function useBattery(on: boolean) {
    const [battery, setBattery] = useState<BatteryState | null>(null);
    usePolling(
        on,
        (alive) =>
            taskbar()
                ?.battery()
                .then((b) => alive() && setBattery((prev) => (prev && prev.present === b.present && prev.percent === b.percent && prev.charging === b.charging ? prev : b)), () => {}),
        () => BATTERY_POLL_MS,
        []
    );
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
    const { visible, size, autoHide, battery: showBattery, tray: showTray, shape } = useAppsStore((s) => s.settings);
    const dropOver = useFileDrop(windows);
    const battery = useBattery(visible && showBattery);
    const tray = useTrayIcons(visible && showTray);

    const system = useMemo<TaskbarSystem>(
        () => ({
            onStart: () => taskbar()?.press("start"),
            onSearch: () => taskbar()?.press("search"),
            onDesktop: () => taskbar()?.press("desktop"),
            onTray: () => taskbar()?.peek("tray"),
            onClock: () => taskbar()?.peek("clock"),
            onBattery: () => window.dockApi?.openSettings("battery"),
            battery,
            trayIcons: tray.icons,
            onTrayClick: tray.click,
            onNumber,
        }),
        [battery, tray.icons, tray.click]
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
        <div className="flex h-screen w-screen">
            <IslandBoundary name="taskbar">
                <AppBar edge={state.settings.edge} align={state.settings.align} className="size-full" openPanel={openPanel} windows={windows} system={system} onReorder={reorderPins} covered={covered} dropOver={dropOver} />
            </IslandBoundary>
        </div>
    );
}
