import { useState, type ReactNode } from "react";
import {
    Bell, ClipboardCopy, ClipboardList, ClipboardPaste, ClipboardType, ExternalLink, File, FilePlus, FolderDown, FolderOpen, FolderSearch,
    HardDriveUpload, ImageIcon, LoaderCircle, MonitorSmartphone, RotateCcw, ShieldAlert, Timer, X, type LucideIcon,
} from "lucide-react";
import { Button } from "@heroui/react";
import { TimeAgo } from "@/components/TimeAgo";
import type { ShareAddResult, ShareItem, SharePatch, ShareState, ShareTarget } from "@/types/share";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

// Compartir con el teléfono: archivos (src-tauri/src/share.rs), textos, enlaces y portapapeles
// (src-tauri/src/share_text.rs). Ajustes y las dos listas de archivos

const SIZES = [
    { value: 25, label: "25 MB" },
    { value: 100, label: "100 MB" },
    { value: 500, label: "500 MB" },
    { value: 2048, label: "2 GB" },
];

/** Los tamaños de siempre, más el guardado si es otro (p. ej. 50 MB, de una versión anterior) */
function sizeOptions(current: number) {
    if (SIZES.some((size) => size.value === current)) return SIZES;
    const label = current % 1024 === 0 ? `${current / 1024} GB` : `${current} MB`;
    return [...SIZES, { value: current, label }].sort((a, b) => a.value - b.value);
}

const KEEP = [
    { value: 1, label: "1 h" },
    { value: 24, label: "1 día" },
    { value: 168, label: "1 semana" },
    { value: 0, label: "Siempre" },
];

type SetState = (state: ShareState) => void;

function formatSize(bytes: number) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString("es-MX", { maximumFractionDigits: 1 })} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString("es-MX", { maximumFractionDigits: 1 })} MB`;
    return `${Math.ceil(bytes / 1024)} KB`;
}

/** Nombre de una captura del portapapeles: "Portapapeles 2026-12-18 14.03.22" */
function clipboardLabel(now = new Date()) {
    const pad = (n: number) => String(n).padStart(2, "0");
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return `Portapapeles ${date} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
}

/** Carpeta de las imágenes o del resto de lo recibido: volver a la de siempre, abrirla o cambiarla */
function FolderRow({ target, label, path, custom, icon, setState }: {
    target: ShareTarget;
    label: string;
    path: string;
    custom: boolean;
    icon: LucideIcon;
    setState: SetState;
}) {
    const api = window.dockApi?.share;
    const [picking, setPicking] = useState(false);
    if (!api) return null;

    const reset = () => void api.set(target === "images" ? { folder: null } : { filesFolder: null }).then((next) => next && setState(next)).catch(() => {});
    const pick = async () => {
        setPicking(true);
        const next = await api.pickFolder(target).catch(() => null);
        if (next) setState(next);
        setPicking(false);
    };

    return (
        <SettingsRow label={label} hint={path} icon={icon}>
            {custom && (
                <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label="Volver a la carpeta de siempre"
                    onPress={reset}
                    className="size-7 min-w-0 text-pill-fg/50 hover:text-pill-fg"
                >
                    <RotateCcw className="size-3.5" />
                </Button>
            )}
            <Button size="sm" variant="ghost" onPress={() => api.open(null, false, target)} className="h-7 px-3 text-xs">
                Abrir
            </Button>
            <Button size="sm" variant="secondary" onPress={() => void pick()} isDisabled={picking} className="h-7 gap-1.5 px-3 text-xs">
                {picking && <LoaderCircle className="size-3.5 animate-spin" />}
                Cambiar…
            </Button>
        </SettingsRow>
    );
}

/** Activar el servicio y cómo trata lo que llega */
export function ShareSettingsGroup({ state, setState }: { state: ShareState | null; setState: SetState }) {
    const api = window.dockApi?.share;
    if (!api) return null;

    if (!state) {
        return (
            <SettingsGroup title="Compartir con el teléfono">
                <p className="flex items-center gap-2 px-3 py-3 text-[11px] text-pill-fg/45">
                    <LoaderCircle className="size-3.5 animate-spin" /> Cargando…
                </p>
            </SettingsGroup>
        );
    }

    const s = state.settings;
    const set = (patch: SharePatch) => void api.set(patch).then((next) => next && setState(next)).catch(() => {});

    return (
        <SettingsGroup title="Compartir con el teléfono">
            <SettingsRow
                label="Compartir con el teléfono"
                hint={
                    s.enabled
                        ? "Archivos, textos y enlaces entre el teléfono y la PC"
                        : "Desactivado: el teléfono no puede enviar ni traer nada (los avisos siguen funcionando)"
                }
                icon={MonitorSmartphone}
            >
                <SettingsSwitch label="Compartir con el teléfono" isSelected={s.enabled} onChange={(enabled) => set({ enabled })} />
            </SettingsRow>

            <FolderRow target="images" label="Carpeta de las imágenes" path={state.folder} custom={s.folder !== null} icon={FolderOpen} setState={setState} />
            <FolderRow
                target="files"
                label="Carpeta de los demás archivos"
                path={state.filesFolder}
                custom={s.filesFolder !== null}
                icon={FolderDown}
                setState={setState}
            />

            <SettingsRow label="Tamaño máximo" hint="Por archivo; los más grandes se rechazan" icon={HardDriveUpload}>
                <Segmented label="Tamaño máximo por archivo" value={s.maxMb} options={sizeOptions(s.maxMb)} onChange={(maxMb) => set({ maxMb })} />
            </SettingsRow>

            <SettingsRow
                label="Programas y scripts"
                hint={
                    s.allowPrograms
                        ? "Se aceptan .exe, .msi, .bat, .ps1…: ábrelos solo si sabes de dónde vienen"
                        : "Se rechazan .exe, .msi, .bat, .ps1… El resto llega marcado como descargado de internet"
                }
                icon={ShieldAlert}
            >
                <SettingsSwitch label="Aceptar programas y scripts del teléfono" isSelected={s.allowPrograms} onChange={(allowPrograms) => set({ allowPrograms })} />
            </SettingsRow>

            <SettingsRow label="Avisar al recibir" hint="Archivos (lo que llega junto, en una sola) y textos copiados" icon={Bell}>
                <SettingsSwitch label="Avisar al recibir algo del teléfono" isSelected={s.notify} onChange={(notify) => set({ notify })} />
            </SettingsRow>

            <SettingsRow label="Copiar al portapapeles" hint="Lo último recibido, listo para Ctrl+V (una imagen, como imagen; otro archivo, en el Explorador o un chat)" icon={ClipboardCopy}>
                <SettingsSwitch label="Copiar al portapapeles lo recibido" isSelected={s.copy} onChange={(copy) => set({ copy })} />
            </SettingsRow>

            <SettingsRow label="Disponibles en el teléfono" hint="Cuánto tiempo siguen en su lista los archivos que ofrece la PC" icon={Timer}>
                <Segmented label="Tiempo que siguen disponibles" value={s.keepHours} options={KEEP} onChange={(keepHours) => set({ keepHours })} />
            </SettingsRow>
        </SettingsGroup>
    );
}

/** Textos, enlaces y el portapapeles (necesitan «Compartir con el teléfono») */
export function ShareTextGroup({ state, setState }: { state: ShareState | null; setState: SetState }) {
    const api = window.dockApi?.share;
    if (!api || !state) return null;
    const s = state.settings;
    const set = (patch: SharePatch) => void api.set(patch).then((next) => next && setState(next)).catch(() => {});

    return (
        <SettingsGroup title="Textos y enlaces">
            <SettingsRow label="Recibir textos" hint="Lo que mandes con «Copiar en la PC» queda en el portapapeles, listo para Ctrl+V" icon={ClipboardType}>
                <SettingsSwitch label="Recibir textos del teléfono" isSelected={s.receiveText} onChange={(receiveText) => set({ receiveText })} />
            </SettingsRow>
            <SettingsRow label="Abrir enlaces" hint="Lo que mandes con «Abrir en la PC» se abre en el navegador (solo http y https)" icon={ExternalLink}>
                <SettingsSwitch label="Abrir enlaces del teléfono" isSelected={s.openLinks} onChange={(openLinks) => set({ openLinks })} />
            </SettingsRow>
            <SettingsRow
                label="Leer el portapapeles"
                hint={
                    s.readClipboard
                        ? "El teléfono puede traer el texto o la imagen que tengas copiados (nunca lo copiado de un gestor de contraseñas)"
                        : "Desactivado: el teléfono no puede ver lo que copias en la PC"
                }
                icon={ClipboardList}
            >
                <SettingsSwitch label="El teléfono puede leer el portapapeles de la PC" isSelected={s.readClipboard} onChange={(readClipboard) => set({ readClipboard })} />
            </SettingsRow>
        </SettingsGroup>
    );
}

function Thumb({ item, onOpen, action }: { item: ShareItem; onOpen: () => void; action: ReactNode }) {
    // Lo que no es una imagen no tiene miniatura; tampoco HEIC ni las imágenes muy grandes
    const [broken, setBroken] = useState(false);
    const ext = item.name.includes(".") ? (item.name.split(".").pop()?.toUpperCase().slice(0, 6) ?? "") : "";
    const Icon = item.image ? ImageIcon : File;

    return (
        <li className="group relative min-w-0">
            <button
                type="button"
                onClick={onOpen}
                title={`${item.name} · ${formatSize(item.size)}`}
                className="block aspect-square w-full overflow-hidden rounded-lg bg-pill-fg/5 outline-none transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-pill-fg/40"
            >
                {broken || !item.image ? (
                    <span className="flex size-full flex-col items-center justify-center gap-1 text-pill-fg/35">
                        <Icon className="size-5" />
                        <span className="text-[9px] font-medium">{ext}</span>
                    </span>
                ) : (
                    <img src={item.url} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="size-full object-cover" />
                )}
            </button>
            <p className="mt-1 truncate text-[10px] text-pill-fg/60">{item.name}</p>
            <p className="truncate text-[10px] text-pill-fg/30">
                {formatSize(item.size)} · <TimeAgo at={item.at} />
            </p>
            <div className="absolute right-1 top-1 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">{action}</div>
        </li>
    );
}

function TileButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
    return (
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} onPress={onPress} className="size-6 min-w-0 rounded-full bg-black/60 text-white hover:bg-black/80">
            {children}
        </Button>
    );
}

/** Lo que la PC ofrece al teléfono y lo último que llegó de él */
export function ShareLists({ state, setState }: { state: ShareState | null; setState: SetState }) {
    const api = window.dockApi?.share;
    const [busy, setBusy] = useState<"files" | "clipboard" | null>(null);
    const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
    if (!api || !state) return null;

    const add = async (kind: "files" | "clipboard", task: () => Promise<ShareAddResult>) => {
        setBusy(kind);
        setNotice(null);
        const result = await task().catch(() => null);
        setBusy(null);
        if (result?.state) setState(result.state);
        if (!result || !result.ok) {
            setNotice({ text: result?.error ?? "No se pudo añadir", error: true });
        } else if (result.skipped) {
            const n = result.skipped;
            setNotice({ text: `${n} no se ${n === 1 ? "pudo" : "pudieron"} añadir (las carpetas no se comparten)`, error: true });
        } else if (result.added) {
            setNotice({ text: result.added === 1 ? "Listo en el teléfono" : `${result.added} archivos listos en el teléfono`, error: false });
        }
    };
    const remove = (id: string | null) => void api.remove(id).then((next) => next && setState(next)).catch(() => {});

    return (
        <>
            <SettingsGroup
                title="Para el teléfono"
                action={
                    <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" onPress={() => void add("clipboard", () => api.addClipboard(clipboardLabel()))} isDisabled={busy !== null} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/60 hover:text-pill-fg">
                            {busy === "clipboard" ? <LoaderCircle className="size-3 animate-spin" /> : <ClipboardPaste className="size-3" />}
                            Pegar
                        </Button>
                        <Button size="sm" variant="ghost" onPress={() => void add("files", api.addFiles)} isDisabled={busy !== null} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/60 hover:text-pill-fg">
                            {busy === "files" ? <LoaderCircle className="size-3 animate-spin" /> : <FilePlus className="size-3" />}
                            Añadir…
                        </Button>
                    </div>
                }
            >
                {state.offered.length === 0 ? (
                    <p className="px-3 py-3 text-[11px] leading-relaxed text-pill-fg/45">
                        Añade archivos de la PC o pega lo que hayas copiado (una captura o archivos del Explorador): aparecen en la pestaña{" "}
                        <b className="text-pill-fg/70">Archivos</b> de la página del teléfono, listos para descargar.
                    </p>
                ) : (
                    <>
                        <ul className="grid grid-cols-6 gap-2.5 p-3">
                            {state.offered.map((item) => (
                                <Thumb
                                    key={item.id}
                                    item={item}
                                    onOpen={() => api.open(item.id)}
                                    action={
                                        <TileButton label={`Dejar de ofrecer ${item.name}`} onPress={() => remove(item.id)}>
                                            <X className="size-3.5" />
                                        </TileButton>
                                    }
                                />
                            ))}
                        </ul>
                        {state.offered.length > 1 && (
                            <div className="flex justify-end px-2 py-1.5">
                                <Button size="sm" variant="ghost" onPress={() => remove(null)} className="h-6 px-2 text-[11px] text-pill-fg/55 hover:text-pill-fg">
                                    Quitar todos
                                </Button>
                            </div>
                        )}
                    </>
                )}
            </SettingsGroup>
            {notice && <p className={`-mt-2 px-1 text-[11px] ${notice.error ? "text-amber-500" : "text-emerald-400"}`}>{notice.text}</p>}

            <SettingsGroup
                title="Recibido"
                action={
                    <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" onPress={() => api.open(null, false, "images")} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/60 hover:text-pill-fg">
                            <FolderOpen className="size-3" />
                            Imágenes
                        </Button>
                        <Button size="sm" variant="ghost" onPress={() => api.open(null, false, "files")} className="h-6 gap-1 px-2 text-[11px] text-pill-fg/60 hover:text-pill-fg">
                            <FolderDown className="size-3" />
                            Archivos
                        </Button>
                    </div>
                }
            >
                {state.received.length === 0 ? (
                    <p className="px-3 py-3 text-[11px] text-pill-fg/45">Lo que envíes desde el teléfono aparecerá aquí.</p>
                ) : (
                    <ul className="grid grid-cols-6 gap-2.5 p-3">
                        {state.received.map((item) => (
                            <Thumb
                                key={item.id}
                                item={item}
                                onOpen={() => api.open(item.id)}
                                action={
                                    <TileButton label={`Mostrar ${item.name} en su carpeta`} onPress={() => api.open(item.id, true)}>
                                        <FolderSearch className="size-3.5" />
                                    </TileButton>
                                }
                            />
                        ))}
                    </ul>
                )}
            </SettingsGroup>
        </>
    );
}
