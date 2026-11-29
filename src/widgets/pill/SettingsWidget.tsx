import { Settings } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// La configuración se abre en el ScreenPanel, no dentro de la píldora
export function SettingsWidget() {
    const openPanel = useScreenPanelStore((s) => s.open);
    const closeWidgets = useWidgetsStore((s) => s.close);

    return (
        <PillContainer
            id="settings"
            label="Configuración"
            circular
            collapsed={<Settings className="w-5" />}
            compact={<Settings className="w-5" />}
            onPress={() => {
                closeWidgets(); // cierra la píldora que estuviera abierta
                openPanel();
            }}
        />
    );
}
