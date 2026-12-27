import { AppWindow, Folder, FolderPlus, HardDrive, Network, RefreshCw, Search, Usb, X } from "lucide-react";
import { Button } from "@heroui/react";
import { useSearchState } from "@/hooks/useSearchState";
import { sizeText, whenText } from "@/lib/search/results";
import type { DriveKind, SearchDrive, SearchPatch, SearchState } from "@/types/search";
import { ResetButton, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

function indexHint(status: SearchState["status"]) {
    if (status.scanning) return "Recorriendo carpetas y discos en segundo plano…";
    const when = status.updatedAt ? `Al día: ${whenText(status.updatedAt)}` : "Aún sin recorrer";
    return status.truncated ? `${when} · hay más archivos de los que caben` : `${when} · se pone al día sola al cambiar algo`;
}

/** Como los llama el Explorador cuando no tienen nombre */
const DRIVE_NAME: Record<DriveKind, string> = {
    system: "Disco local",
    fixed: "Disco local",
    external: "Disco externo",
    removable: "USB",
    network: "Unidad de red",
};
const DRIVE_ICON = { system: HardDrive, fixed: HardDrive, external: Usb, removable: Usb, network: Network } as const;

const driveName = (drive: SearchDrive) => `${drive.label || DRIVE_NAME[drive.kind]} (${drive.letter}:)`;

function driveHint(drive: SearchDrive) {
    if (!drive.on) {
        if (drive.kind === "system") return "Solo tus carpetas (abajo)";
        if (drive.kind === "network") return "Recorrer la red puede ir lento";
        return drive.size ? `${sizeText(drive.size)} · sin buscar` : "Sin buscar";
    }
    if (drive.files === null) return drive.scanning ? "Recorriendo el disco…" : "Aún sin recorrer";
    const count = `${drive.files.toLocaleString("es-MX")} archivos y carpetas`;
    if (drive.scanning) return `${count} · actualizando…`;
    if (drive.truncated) return `${count} · no caben todos`;
    if (drive.kind === "system") return `${count} · sin Windows, los programas ni tus carpetas`;
    if (drive.kind === "removable" || drive.kind === "external") return `${count} · mientras esté conectado`;
    return count;
}

/** El buscador del dock: la tecla Windows, qué busca y en qué discos y carpetas (src-tauri/src/search.rs) */
export function SearchSection() {
    const api = window.dockApi?.search;
    const [state, setState] = useSearchState();

    if (!api) return <p className="py-10 text-center text-xs text-pill-fg/40">Disponible solo en la app de escritorio</p>;
    if (!state) return null;

    const set = (patch: SearchPatch) => void api.set(patch).then(setState).catch(() => {});
    const remove = (path: string) => set({ folders: state.folders.filter((f) => f.path !== path).map((f) => f.path) });
    const { status } = state;

    return (
        <div className="flex flex-col gap-5">
            <SettingsGroup title="Tecla Windows">
                <SettingsRow label="Abrir este buscador con la tecla Windows" hint="También Win+S y los botones Inicio y Buscar de la barra; Ctrl+Esc abre el menú Inicio de Windows" icon={Search}>
                    <SettingsSwitch label="Abrir este buscador con la tecla Windows" isSelected={state.winKey} onChange={(winKey) => set({ winKey })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Qué busca">
                <SettingsRow label="Programas instalados" hint="Los de Archivos de programa, aunque no salgan en el menú Inicio" icon={AppWindow}>
                    <SettingsSwitch label="Programas instalados" isSelected={state.programs} onChange={(programs) => set({ programs })} />
                </SettingsRow>
            </SettingsGroup>

            {state.drives.length > 0 && (
                <SettingsGroup title="Discos">
                    {state.drives.map((drive) => (
                        <SettingsRow key={drive.letter} label={driveName(drive)} hint={driveHint(drive)} icon={DRIVE_ICON[drive.kind]}>
                            <SettingsSwitch label={`Buscar en ${driveName(drive)}`} isSelected={drive.on} onChange={(on) => set({ drives: { [drive.letter]: on } })} />
                        </SettingsRow>
                    ))}
                </SettingsGroup>
            )}

            <SettingsGroup title="Carpetas" action={state.custom ? <ResetButton onPress={() => set({ folders: null })} /> : undefined}>
                {state.folders.map((folder) => (
                    <SettingsRow key={folder.path} label={folder.name} hint={folder.missing ? "No se encuentra: ¿un disco desconectado?" : folder.path} icon={Folder}>
                        {state.folders.length > 1 && (
                            <Button
                                isIconOnly
                                variant="ghost"
                                size="sm"
                                aria-label={`Dejar de buscar en ${folder.name}`}
                                onPress={() => remove(folder.path)}
                                className="size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-pill-fg"
                            >
                                <X className="size-3.5" />
                            </Button>
                        )}
                    </SettingsRow>
                ))}
                <SettingsRow label="Añadir una carpeta" hint="Con todo lo que tiene dentro; sale con su nombre y un poco por delante" icon={FolderPlus}>
                    <Button size="sm" variant="secondary" onPress={() => void api.pickFolder().then(setState).catch(() => {})} className="h-7 px-3 text-xs">
                        Elegir…
                    </Button>
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Índice">
                <SettingsRow
                    label={`${status.files.toLocaleString("es-MX")} archivos y carpetas · ${status.programs.toLocaleString("es-MX")} programas`}
                    hint={indexHint(status)}
                    icon={RefreshCw}
                >
                    <Button size="sm" variant="secondary" isDisabled={status.scanning} onPress={() => api.refresh(true)} className="h-7 px-3 text-xs">
                        {status.scanning ? "Actualizando…" : "Actualizar ahora"}
                    </Button>
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
