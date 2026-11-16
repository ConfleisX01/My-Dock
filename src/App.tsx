import { LayoutGroup } from "motion/react";
import { NotificationIsland } from "@/components/NotificationIsland";
import { useClickThrough } from "@/hooks/useClickThrough";
import { useIncomingNotifications } from "@/hooks/useIncomingNotifications";
import { useIslandBounds } from "@/hooks/useIslandBounds";
import { useKeyboardFocus } from "@/hooks/useKeyboardFocus";
import { useMediaBridge } from "@/hooks/useMediaBridge";
import { useNotificationBridge } from "@/hooks/useNotificationBridge";
import { useThemeVars } from "@/hooks/useThemeVars";
import { WidgetGrid } from "@/widgets/grid/WidgetGrid";
import { PILL_WIDGETS } from "@/widgets/registry";
import { ScreenPanel } from "./components/ScreenPanel";
import { IslandBoundary } from "./components/IslandBoundary";

const LEFT_WIDGETS = PILL_WIDGETS.filter((w) => w.zone === "left");
const RIGHT_WIDGETS = PILL_WIDGETS.filter((w) => w.zone === "right");

function App() {
  // Integración con Electron (ventana transparente, foco y datos del sistema)
  useClickThrough();
  useIslandBounds();
  useKeyboardFocus();
  useNotificationBridge();
  useMediaBridge();

  // Estado de la UI
  useThemeVars();
  useIncomingNotifications();

  return (
    <LayoutGroup>
      <div className="flex flex-col gap-2 w-screen h-screen items-start justify-between">
        <div className="w-full flex p-2">
          <div className="flex flex-1 items-start gap-2 z-10">
            {LEFT_WIDGETS.map(({ id, component: Widget }) => <IslandBoundary key={id} name={id}><Widget /></IslandBoundary>)}
          </div>
          <div className="flex flex-1 items-start justify-end gap-2 z-10">
            {RIGHT_WIDGETS.map(({ id, component: Widget }) => <IslandBoundary key={id} name={id}><Widget /></IslandBoundary>)}
          </div>
        </div>
        <div className="w-full flex-1 hidden">
          <WidgetGrid />
        </div>

        <IslandBoundary name="notification-island"><NotificationIsland /></IslandBoundary>

        <IslandBoundary name="screen-panel"><ScreenPanel /></IslandBoundary>
      </div>
    </LayoutGroup>
  );
}

export default App;
