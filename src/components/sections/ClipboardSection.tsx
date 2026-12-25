import { ClipboardList, Eraser } from "lucide-react";
import { Button } from "@heroui/react";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useSettingsStore } from "@/stores/settings.store";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

/** Historial del portapapeles (antes, en Widgets › Comportamiento) */
export function ClipboardSection() {
    const enabled = useSettingsStore((s) => s.pills.clipboard);
    const setPills = useSettingsStore((s) => s.setPills);
    const unpinned = useClipboardStore((s) => s.items.filter((i) => !i.pinned).length);
    const api = window.dockApi?.clipboard;

    return (
        <div className="flex flex-col gap-5">
            <SettingsGroup title="Historial">
                <SettingsRow
                    label="Historial del portapapeles"
                    hint="Solo en memoria; nunca guarda lo que copian los gestores de contraseñas"
                    icon={ClipboardList}
                    from="Widgets › Comportamiento"
                >
                    <SettingsSwitch label="Historial del portapapeles" isSelected={enabled} onChange={(clipboard) => setPills({ clipboard })} />
                </SettingsRow>
                {api && (
                    <SettingsRow label="Vaciar el historial" hint={unpinned > 0 ? "Quita lo copiado; lo fijado se queda" : "No hay nada que quitar"} icon={Eraser} isDisabled={unpinned === 0}>
                        <Button size="sm" variant="secondary" isDisabled={unpinned === 0} onPress={() => void api.clear()} className="h-7 px-3 text-xs">
                            Vaciar
                        </Button>
                    </SettingsRow>
                )}
            </SettingsGroup>
        </div>
    );
}
