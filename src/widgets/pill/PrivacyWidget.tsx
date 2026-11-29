import { Mic, Settings2, Video, type LucideIcon } from "lucide-react";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { PRIVACY_COLORS } from "@/lib/privacy";
import { usePrivacyStore } from "@/stores/privacy.store";
import type { PrivacyApp } from "@/types/media";

function Dot({ color }: { color: string }) {
    return (
        <span className="relative flex size-2">
            <span className="island-fx absolute inset-0 animate-ping rounded-full opacity-60" style={{ background: color }} />
            <span className="relative size-2 rounded-full" style={{ background: color }} />
        </span>
    );
}

function DeviceList({ title, icon: Icon, color, apps, page }: {
    title: string;
    icon: LucideIcon;
    color: string;
    apps: PrivacyApp[];
    page: "microphone" | "camera";
}) {
    if (apps.length === 0) return null;
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 px-1 text-[11px]">
                <Icon className="size-3.5" style={{ color }} />
                <span className="flex-1 font-semibold uppercase tracking-wide" style={{ color }}>{title}</span>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`Configuración de privacidad: ${title.toLowerCase()}`}
                    onPress={() => window.dockApi?.openSettings(page)}
                    className="size-6 min-w-0 rounded-full text-pill-fg/40 hover:bg-pill-fg/10 hover:text-pill-fg"
                >
                    <Settings2 className="size-3.5" />
                </Button>
            </div>
            <ul className="flex flex-col gap-1">
                {apps.map((app) => (
                    <li
                        key={app.id}
                        title={app.id}
                        className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs"
                        style={{ background: `color-mix(in srgb, ${color} 12%, color-mix(in srgb, var(--pill-fg) 4%, transparent))` }}
                    >
                        <Dot color={color} />
                        <span className="min-w-0 truncate font-medium">{app.name}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * Indicador de privacidad: solo aparece mientras alguna app usa el micrófono (punto naranja) o
 * la cámara (punto verde). Abierta, dice cuáles (ver helper/PrivacyWatcher.cs).
 */
export function PrivacyWidget() {
    const microphone = usePrivacyStore((s) => s.microphone);
    const camera = usePrivacyStore((s) => s.camera);
    if (microphone.length === 0 && camera.length === 0) return null;

    const using = [microphone.length && "micrófono", camera.length && "cámara"].filter(Boolean).join(" y ");
    const names = [...new Set([...camera, ...microphone].map((a) => a.name))].join(", ");

    return (
        <PillContainer
            id="privacy"
            label={`En uso: ${using} (${names})`}
            compact={
                <span className="flex items-center gap-1">
                    {microphone.length > 0 && <Dot color={PRIVACY_COLORS.microphone} />}
                    {camera.length > 0 && <Dot color={PRIVACY_COLORS.camera} />}
                </span>
            }
            collapsed={
                <span className="flex items-center gap-1.5">
                    {microphone.length > 0 && <Mic className="w-4" style={{ color: PRIVACY_COLORS.microphone }} />}
                    {camera.length > 0 && <Video className="w-4" style={{ color: PRIVACY_COLORS.camera }} />}
                </span>
            }
            expanded={
                <div className="flex w-64 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
                    <h3 className="px-1 text-sm font-semibold">En uso ahora</h3>
                    <DeviceList title="Cámara" icon={Video} color={PRIVACY_COLORS.camera} apps={camera} page="camera" />
                    <DeviceList title="Micrófono" icon={Mic} color={PRIVACY_COLORS.microphone} apps={microphone} page="microphone" />
                    <p className="px-1 text-[10px] text-pill-fg/40">Desaparece en cuanto dejan de usarlos</p>
                </div>
            }
        />
    );
}
