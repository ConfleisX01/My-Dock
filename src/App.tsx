import { useNotificationBridge } from "@/features/dock/hooks/useNotificationBridge";
import { useClickThrough } from "./features/dock/hooks/useClickThrough";
import { useKeyboardFocus } from "./features/dock/hooks/useKeyboardFocus";
import { useMediaBridge } from "./features/dock/hooks/useMediaBridge";
import { useTrackPeek } from "./features/dock/hooks/useTrackPeek";
import { LayoutGroup } from "motion/react";
import { Widgets } from "./v2/registry";
import { useThemeVars } from "./v2/hooks/useThemeVars";
import { useIncomingNotifications } from "./v2/hooks/useIncomingNotifications";

function App() {
  useClickThrough();
  useKeyboardFocus();
  useNotificationBridge();
  useMediaBridge();
  useTrackPeek();
  useThemeVars();
  useIncomingNotifications();

  const left = Widgets.filter((w) => w.zone === "left");
  const right = Widgets.filter((w) => w.zone === "right");

  return (
    <LayoutGroup>
      <div className="flex w-full items-start justify-between p-2">
        <div className="flex flex-1 items-start gap-2">
          {left.map(({ id, component: C }) => <C key={id} />)}
        </div>
        <div className="flex flex-1 items-start justify-end gap-2">
          {right.map(({ id, component: C }) => <C key={id} />)}
        </div>
      </div>
    </LayoutGroup>
  );
}

export default App;
