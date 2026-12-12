import { Settings } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { useAppsStore } from "@/stores/apps.store";
import { useScreenPanelStore } from "@/stores/screen-panel.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// La configuración se abre en el ScreenPanel, no dentro de la píldora. El botón vive en la barra de
// apps (abajo); esta píldora solo aparece arriba si la barra está oculta, para no perder el acceso
export function SettingsWidget() {
    const openPanel = useScreenPanelStore((s) => s.open);
    const closeWidgets = useWidgetsStore((s) => s.close);
    const appBarVisible = useAppsStore((s) => s.settings.visible);
    if (appBarVisible) return null;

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
