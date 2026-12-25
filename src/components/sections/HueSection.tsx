import { Gamepad2, Smartphone } from "lucide-react";
import { HueBulbSettings } from "./HueBulbSettings";
import { GoTo, SettingsGroup, SettingsRow } from "./SettingsControls";

/** El foco Hue por Bluetooth (antes, dentro de Widgets) */
export function HueSection() {
    if (!window.dockApi?.hue) {
        return <p className="py-10 text-center text-xs text-pill-fg/40">Disponible en la versión con Tauri</p>;
    }

    return (
        <div className="flex flex-col gap-5">
            <HueBulbSettings />
            <SettingsGroup title="Escenas">
                <SettingsRow label="Escena del modo juego" hint="Se elige en Concentración › Modo juego" icon={Gamepad2}>
                    <GoTo section="focus" />
                </SettingsRow>
            </SettingsGroup>
            {/* El teléfono no se conecta al foco: le pide a la PC lo que quiere (GET y POST /hue, hue.rs) */}
            <SettingsGroup title="Desde el teléfono">
                <SettingsRow
                    label="App My Dock › Luz Hue"
                    hint="Controla esta luz a través de la PC, sin el Bluetooth del teléfono. Usa la conexión de Configuración › Teléfono"
                    icon={Smartphone}
                >
                    <GoTo section="phone">Conectar</GoTo>
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
