import { Settings } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { SettingsPanel } from "@/components/SettingsPanel";

export function SettingsWidget() {
    return (
        <PillContainer
            id="settings"
            circular
            autoCloseMs={0} // los diálogos nativos (selector de color, archivos) sacan el ratón de la píldora
            collapsed={<Settings className="w-5" />}
            compact={<Settings className="w-5" />}
            expanded={<SettingsPanel />}
        />
    );
}
