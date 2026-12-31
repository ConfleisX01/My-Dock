import type { ReactNode } from "react";
import { DesktopWidgets } from "@/desktop/DesktopWidgets";
import { useStoreSync } from "@/hooks/useStoreSync";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useThemeVars } from "@/hooks/useThemeVars";
import { TOPBAR_HEIGHTS } from "@/lib/topbar";
import { useAppsStore } from "@/stores/apps.store";
import { useCalendarStore } from "@/stores/calendar.store";
import { useDndStore } from "@/stores/dnd.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { useThemeStore } from "@/stores/theme.store";
import { Taskbar } from "@/taskbar/TaskbarApp";
import { TopBar } from "@/topbar/TopBar";
import type { DeskRect } from "@/types/desk";
import { useDeskLayout, useDeskWindows } from "./hooks";
import "./desk.css";

// Lo que enseñan las tres partes, tal como lo guarda el dock (esta ventana no escribe nada: lo que
// cambia se lo pide al dock, como reordenar las apps fijadas o descartar un aviso)
const SYNCED = [
    useAppsStore, useSettingsStore, useThemeStore, useDndStore, useNotificationStore, usePackagesStore, useExpensesStore, useSubscriptionsStore, useCalendarStore,
] as const;

type PartName = "topbar" | "widgets" | "taskbar";

/** Una parte, en su rectángulo de la ventana */
function Part({ name, rect, children }: { name: PartName; rect: DeskRect; children: ReactNode }) {
    return (
        <div data-desk-part={name} className="desk-part absolute" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
            {children}
        </div>
    );
}

/**
 * Los widgets empiezan donde el área de trabajo, que sube hasta arriba del todo si la barra superior
 * no reserva su franja: entonces, debajo de ella
 */
function belowBar(widgets: DeskRect, topbar: DeskRect | null, barHeight: number): DeskRect {
    const bottom = topbar ? topbar.y + barHeight : 0;
    const inset = Math.max(0, Math.min(widgets.height, bottom - widgets.y));
    return inset > 0 ? { ...widgets, y: widgets.y + inset, height: widgets.height - inset } : widgets;
}

/**
 * La ventana del escritorio (src-tauri/src/desk.rs): de lado a lado del monitor principal, siempre
 * encima y transparente salvo lo que enseña. Lleva la barra superior arriba, los widgets en su
 * esquina y la barra de tareas principal (si va en este monitor). Una sola ventana para las tres:
 * con «Mostrar escritorio» (Win+D) vuelve encima entera, también los widgets. Por orden de abajo a
 * arriba: los widgets, la barra de tareas y la barra superior (sus menús caen encima de los widgets)
 */
export function DeskApp() {
    useThemeVars();
    useSystemAccent();
    useStoreSync(SYNCED);
    const layout = useDeskLayout();
    const windows = useDeskWindows(!!layout?.widgets);
    const barHeight = useSettingsStore((s) => TOPBAR_HEIGHTS[s.topBar.size]);
    if (!layout) return null;
    const widgets = layout.widgets && belowBar(layout.widgets, layout.topbar, barHeight);

    return (
        <div className="relative h-screen w-screen overflow-hidden">
            {widgets && (
                <Part name="widgets" rect={widgets}>
                    <DesktopWidgets windows={windows} at={widgets} />
                </Part>
            )}
            {layout.taskbar && (
                <Part name="taskbar" rect={layout.taskbar}>
                    <Taskbar />
                </Part>
            )}
            {layout.topbar && (
                <Part name="topbar" rect={layout.topbar}>
                    <TopBar />
                </Part>
            )}
        </div>
    );
}
