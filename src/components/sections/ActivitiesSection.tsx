import type { LucideIcon } from "lucide-react";
import { BatteryCharging, Disc3, Headphones, Mic, Timer, Volume2 } from "lucide-react";
import { DEFAULT_ACTIVITIES, useSettingsStore, type ActivitySettings } from "@/stores/settings.store";
import { PageActions, ResetButton, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

// Avisos breves del sistema en la isla central (ver ActivityIsland)
const ACTIVITY_ROWS: { key: keyof ActivitySettings; label: string; hint: string; icon: LucideIcon }[] = [
    { key: "song", label: "Canción nueva", hint: "Portada y título al cambiar de pista (no en No molestar)", icon: Disc3 },
    { key: "volume", label: "Volumen", hint: "Al cambiarlo con las teclas o desde Windows", icon: Volume2 },
    { key: "audioDevice", label: "Salida de audio", hint: "Al conectar auriculares o cambiar de altavoces", icon: Headphones },
    { key: "power", label: "Cargador y batería", hint: "Al conectar o quitar el cargador y con batería baja", icon: BatteryCharging },
    { key: "timer", label: "Temporizador en marcha", hint: "Tiempo restante fijo en la isla mientras corre", icon: Timer },
    { key: "privacy", label: "Micrófono y cámara", hint: "Cuando una app empieza a usarlos", icon: Mic },
];

export function ActivitiesSection() {
    const activities = useSettingsStore((s) => s.activities);
    const setActivities = useSettingsStore((s) => s.setActivities);

    return (
        <div className="flex flex-col gap-5">
            <PageActions>
                <ResetButton onPress={() => setActivities(DEFAULT_ACTIVITIES)} />
            </PageActions>

            <SettingsGroup title="En la isla central" from="Widgets">
                {ACTIVITY_ROWS.map(({ key, label, hint, icon }) => (
                    <SettingsRow key={key} label={label} hint={hint} icon={icon}>
                        <SettingsSwitch label={label} isSelected={activities[key]} onChange={(value) => setActivities({ [key]: value })} />
                    </SettingsRow>
                ))}
            </SettingsGroup>
        </div>
    );
}
