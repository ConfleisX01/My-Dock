import { Download, LoaderCircle, RefreshCw, RotateCw, Sparkles } from "lucide-react";
import { Button } from "@heroui/react";
import { formatAgo } from "@/components/notification/accent";
import { useSettingsStore } from "@/stores/settings.store";
import { useUpdaterStore } from "@/stores/updater.store";
import type { UpdaterState } from "@/types/updater";
import { SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

function describe(state: UpdaterState | null): string {
    if (!state) return "Comprobando…";
    switch (state.status) {
        case "checking":
            return "Buscando actualizaciones…";
        case "downloading":
            return `Descargando la versión ${state.version}… ${Math.round((state.progress ?? 0) * 100)} %`;
        case "ready":
            return `La versión ${state.version} está lista para instalar`;
        case "up-to-date":
            return `Al día${state.checkedAt ? ` · comprobado ${formatAgo(state.checkedAt)}` : ""}`;
        case "error":
            return state.error ?? "No se pudo comprobar";
        default:
            return "Sin comprobar todavía";
    }
}

/**
 * Actualizaciones automáticas (ver hooks/useUpdater.ts): versión instalada, buscar ahora,
 * instalar la descargada y desactivar la comprobación automática.
 */
export function UpdateSettings() {
    const api = window.dockApi?.updater;
    const state = useUpdaterStore((s) => s.state);
    const updates = useSettingsStore((s) => s.updates);
    const setUpdates = useSettingsStore((s) => s.setUpdates);
    if (!api) return null;

    const busy = state?.status === "checking" || state?.status === "downloading";
    const ready = state?.status === "ready";

    return (
        <SettingsGroup title="Actualizaciones" from="Pantalla">
            <SettingsRow label={`My Dock ${state?.current ?? ""}`.trim()} hint={describe(state)} icon={ready ? Download : Sparkles}>
                {ready ? (
                    <Button size="sm" onPress={() => void api.install()} className="h-7 gap-1.5 rounded-lg bg-pill-accent px-3 text-xs text-pill-on-accent">
                        <RotateCw className="size-3.5" />
                        Reiniciar e instalar
                    </Button>
                ) : (
                    <Button size="sm" variant="secondary" onPress={() => void api.check()} isDisabled={busy} className="h-7 gap-1.5 px-3 text-xs">
                        {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                        Buscar ahora
                    </Button>
                )}
            </SettingsRow>
            {state?.status === "downloading" && (
                <div className="px-3 pb-3">
                    <div className="h-1 overflow-hidden rounded-full bg-pill-fg/10">
                        <div className="h-full rounded-full bg-pill-accent transition-[width]" style={{ width: `${Math.round((state.progress ?? 0) * 100)}%` }} />
                    </div>
                </div>
            )}
            {ready && state.notes && (
                <p className="whitespace-pre-line px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/55">{state.notes}</p>
            )}
            <SettingsRow label="Buscar actualizaciones solas" hint="Al arrancar y cada 6 horas; se descargan en segundo plano y la isla avisa" icon={RefreshCw}>
                <SettingsSwitch label="Buscar actualizaciones solas" isSelected={updates.auto} onChange={(auto) => setUpdates({ auto })} />
            </SettingsRow>
        </SettingsGroup>
    );
}
