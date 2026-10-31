import { useNotificationBridge } from "@/features/dock/hooks/useNotificationBridge";
import { useClickThrough } from "./features/dock/hooks/useClickThrough";
import { useMediaBridge } from "./features/dock/hooks/useMediaBridge";
import { useTrackPeek } from "./features/dock/hooks/useTrackPeek";
import { LayoutGroup } from "motion/react";
import { Widgets } from "./v2/registry";
import Dock from "./v2/widgets/Dock";

function App() {
  useClickThrough();
  useNotificationBridge();
  useMediaBridge();
  useTrackPeek();

  const left = Widgets.filter((w) => w.zone === "left");
  const right = Widgets.filter((w) => w.zone === "right");

  return (
    <LayoutGroup>
      <div className="flex w-full items-start justify-between p-2">
        <div className="flex flex-1 items-start gap-2">
          {left.map(({ id, component: C }) => <C key={id} />)}
        </div>
        <div className="flex justify-center">
          <Dock />
        </div>
        <div className="flex flex-1 items-start justify-end gap-2">
          {right.map(({ id, component: C }) => <C key={id} />)}
        </div>
      </div>
    </LayoutGroup>
  );
}

export default App;
