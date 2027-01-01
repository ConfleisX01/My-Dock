import { useEffect } from "react";
import { LayoutGroup } from "motion/react";
import { NotificationIsland } from "@/components/NotificationIsland";
import { ActivityIsland } from "@/components/ActivityIsland";
import { SearchPanel } from "@/components/search/SearchPanel";
import { useActivities } from "@/hooks/useActivities";
import { useCalendar } from "@/hooks/useCalendar";
import { useReminders } from "@/hooks/useReminders";
import { useSubscriptionReminders } from "@/hooks/useSubscriptionReminders";
import { usePackageAlerts } from "@/hooks/usePackageAlerts";
import { useMercadoLibreLinks } from "@/hooks/useMercadoLibreLinks";
import { useExpenses } from "@/hooks/useExpenses";
import { useDesktopWidgets } from "@/hooks/useDesktopWidgets";
import { useAppInbox } from "@/hooks/useAppInbox";
import { useCloudInbox } from "@/hooks/useCloudInbox";
import { useCloudSync } from "@/hooks/useCloudSync";
import { useClipboardHistory } from "@/hooks/useClipboardHistory";
import { useAiApi } from "@/hooks/useAiApi";
import { useAiNotifications } from "@/hooks/useAiNotifications";
import { usePrivacy } from "@/hooks/usePrivacy";
import { useHue } from "@/hooks/useHue";
import { useTopBarRequests } from "@/hooks/useTopBarRequests";
import { useUpdater } from "@/hooks/useUpdater";
import { useGameMode } from "@/hooks/useGameMode";
import { useTimer } from "@/hooks/useTimer";
import { useDnd } from "@/hooks/useDnd";
import { useIncomingNotifications } from "@/hooks/useIncomingNotifications";
import { useIslandBounds } from "@/hooks/useIslandBounds";
import { useKeyboardFocus } from "@/hooks/useKeyboardFocus";
import { useMediaBridge } from "@/hooks/useMediaBridge";
import { useNotificationBridge } from "@/hooks/useNotificationBridge";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useSystemAccent } from "@/hooks/useSystemAccent";
import { useThemeVars } from "@/hooks/useThemeVars";
import { useStoreSync } from "@/hooks/useStoreSync";
import { SHARED_STORES, useSettingsWindowServer } from "@/lib/settings-link";
import { PILL_COMPONENTS } from "@/widgets/registry";
import type { PillZone } from "@/widgets/pill-layout";
import { pillOnDesktop, useSettingsStore } from "@/stores/settings.store";
import { resolveScreenSection, useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useAppsStore } from "@/stores/apps.store";
import { ScreenPanel } from "./components/ScreenPanel";
import { IslandBoundary } from "./components/IslandBoundary";
import { AppBar } from "./widgets/taskbar/AppBar";

/**
 * Píldoras visibles de una zona, en el orden elegido en Configuración › Píldoras. Las de Paquetes
 * y Gastos no, mientras su widget está en el escritorio y las sustituye.
 */
function PillZoneList({ zone }: { zone: PillZone }) {
  const layout = useSettingsStore((s) => s.pillLayout);
  const desktop = useSettingsStore((s) => s.desktopWidgets);
  return layout
    .filter((p) => p.zone === zone && p.visible && PILL_COMPONENTS[p.id] && !pillOnDesktop(desktop, p.id))
    .map(({ id }) => {
      const Widget = PILL_COMPONENTS[id];
      return <IslandBoundary key={id} name={id}><Widget /></IslandBoundary>;
    });
}

/**
 * Barra de apps: aquí abajo, salvo que haga de barra de tareas en su propia ventana
 * (Configuración › Barra de apps). Hasta saberlo no se pinta, para que no aparezca y se vaya.
 */
function DockAppBar() {
  const { available, state } = useTaskbar();

  // La barra de tareas abre la configuración aquí, que es donde vive el panel
  useEffect(
    () =>
      window.dockApi?.taskbar?.onOpenPanel((section) => {
        useWidgetsStore.getState().close();
        useScreenPanelStore.getState().open(resolveScreenSection(section));
      }),
    []
  );

  // "Fijar en la barra" desde una ventana abierta de la barra de tareas: las apps fijadas se
  // guardan aquí (la barra solo las refleja)
  useEffect(
    () =>
      window.dockApi?.onPinRequest?.((item) => {
        if ((item.kind === "app" || item.kind === "file") && typeof item.target === "string" && typeof item.name === "string") {
          useAppsStore.getState().pin({ kind: item.kind, target: item.target, name: item.name, icon: typeof item.icon === "string" ? item.icon : null });
        }
      }),
    []
  );

  // La barra de tareas reordenó las apps fijadas arrastrándolas
  useEffect(
    () =>
      window.dockApi?.taskbar?.onReorderPins((ids) => {
        if (Array.isArray(ids)) useAppsStore.getState().reorder(ids.filter((id): id is string => typeof id === "string").slice(0, 64));
      }),
    []
  );

  if (available && (!state || state.settings.enabled)) return null;
  return <IslandBoundary name="app-bar"><AppBar /></IslandBoundary>;
}

function App() {
  // Integración con la ventana del dock (transparente, foco y datos del sistema)
  useIslandBounds();
  useKeyboardFocus();
  useShortcuts();
  useNotificationBridge();
  useMediaBridge();

  // Estado de la UI
  useThemeVars();
  useSystemAccent();
  useIncomingNotifications();
  useDnd();
  useActivities();
  useTimer();
  useReminders();
  useSubscriptionReminders();
  usePackageAlerts();
  useMercadoLibreLinks();
  useExpenses();
  useDesktopWidgets();
  // La ventana de Configuración: lo que guarda allí se vuelve a leer aquí, y se le atiende
  useStoreSync(SHARED_STORES);
  useSettingsWindowServer();
  useAppInbox();
  useCloudInbox();
  useCloudSync();
  useCalendar();
  usePrivacy();
  useHue();
  useTopBarRequests();
  useUpdater();
  useGameMode();
  useClipboardHistory();
  // La IA local (Configuración › IA local y Avisos de IA): su foto del dock y sus avisos
  useAiApi();
  useAiNotifications();

  return (
    <LayoutGroup>
      <div className="flex flex-col gap-2 w-screen h-screen items-start justify-between">
        <div className="w-full flex p-2">
          <div className="flex flex-1 items-start gap-2 z-10">
            <PillZoneList zone="left" />
          </div>
          <div className="flex flex-1 items-start justify-end gap-2 z-10">
            <PillZoneList zone="right" />
          </div>
        </div>

        {/* Barra de apps fijadas, en la parte inferior */}
        <DockAppBar />

        {/* Actividades en vivo debajo en el orden: una notificación siempre queda por encima */}
        <IslandBoundary name="activity-island"><ActivityIsland /></IslandBoundary>
        <IslandBoundary name="notification-island"><NotificationIsland /></IslandBoundary>

        <IslandBoundary name="screen-panel"><ScreenPanel /></IslandBoundary>
        <IslandBoundary name="search"><SearchPanel /></IslandBoundary>
      </div>
    </LayoutGroup>
  );
}

export default App;
