import { Power } from "lucide-react";
import { useDockDisplay } from "@/hooks/useDockDisplay";
import { UpdateSettings } from "./UpdateSettings";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

/** Arrancar con Windows y las actualizaciones (antes, al final de Pantalla) */
export function StartupSection() {
    const { available, login, setOpenAtLogin } = useDockDisplay();
    const updates = Boolean(window.dockApi?.updater);

    if (!available && !updates) {
        return <p className="py-10 text-center text-xs text-pill-fg/40">Disponible solo en la app de escritorio</p>;
    }

    return (
        <div className="flex flex-col gap-5">
            {available && (
                <SettingsGroup title="Sistema">
                    <SettingsRow
                        label="Iniciar con Windows"
                        hint={
                            login?.unavailable ??
                            (login?.dev ? "Arrancará la versión compilada (npm run build), no el modo desarrollo" : "Abre el dock al iniciar sesión")
                        }
                        icon={Power}
                        from="Pantalla › Sistema"
                    >
                        <SettingsSwitch
                            label="Iniciar con Windows"
                            isSelected={login?.openAtLogin ?? false}
                            isDisabled={!login || Boolean(login.unavailable)}
                            onChange={setOpenAtLogin}
                        />
                    </SettingsRow>
                </SettingsGroup>
            )}

            <UpdateSettings />
        </div>
    );
}
