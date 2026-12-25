import { useState, type FormEvent } from "react";
import { AlertCircle, Bluetooth, Check, Lightbulb, LoaderCircle, Search, Signal, SignalLow, SignalMedium, X } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useHueStore } from "@/stores/hue.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { HueDevice, HueStatus } from "@/types/hue";
import { SettingsGroup, SettingsRow } from "./SettingsControls";

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

const STATUS: Record<HueStatus, { label: string; color: "success" | "accent" | "warning" | "default" }> = {
    connected: { label: "Conectado", color: "success" },
    searching: { label: "Buscando", color: "accent" },
    unavailable: { label: "No disponible", color: "warning" },
    off: { label: "Píldora desactivada", color: "default" },
};

function SignalIcon({ rssi }: { rssi: number | null }) {
    if (rssi === null) return null;
    const [Icon, label] = rssi >= -60 ? [Signal, "Muy cerca"] : rssi >= -75 ? [SignalMedium, "Cerca"] : [SignalLow, "Lejos"];
    return (
        <span title={`${label} (${rssi} dBm)`} className="flex items-center gap-1 text-[10px] text-pill-fg/40">
            <Icon className="size-3" />
            {label}
        </span>
    );
}

function DeviceRow({ device, selected, onUse }: { device: HueDevice; selected: boolean; onUse: () => void }) {
    return (
        <div className="flex items-center gap-3 px-3 py-2 text-xs">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-pill-fg/5 text-pill-fg/60">
                <Lightbulb className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
                <p className="truncate text-pill-fg/85">{device.name ?? "Foco Hue"}</p>
                <p className="flex items-center gap-2 font-mono text-[10px] text-pill-fg/40">
                    {device.address}
                    <SignalIcon rssi={device.rssi} />
                </p>
            </div>
            {selected ? (
                <Chip size="sm" variant="soft" color="success">
                    <Check className="size-3" /> Elegido
                </Chip>
            ) : (
                <Button size="sm" variant="secondary" onPress={onUse} className="h-7 px-3 text-xs">
                    Usar
                </Button>
            )}
        </div>
    );
}

/** Dirección escrita a mano (la que da la app de Hue o la de Windows) */
function ManualAddress({ onSave }: { onSave: (address: string) => void }) {
    const [value, setValue] = useState("");
    const valid = MAC.test(value.trim());

    const submit = (e: FormEvent) => {
        e.preventDefault();
        if (!valid) return;
        onSave(value.trim().toUpperCase());
        setValue("");
    };

    return (
        <form onSubmit={submit} className="flex items-center gap-2 px-3 py-2.5">
            <input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="AA:BB:CC:DD:EE:FF"
                aria-label="Dirección Bluetooth del foco"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-lg bg-pill-fg/5 px-2.5 py-1.5 font-mono text-xs uppercase outline-none placeholder:normal-case placeholder:text-pill-fg/30 focus:bg-pill-fg/10"
            />
            <Button type="submit" size="sm" variant="ghost" isDisabled={!valid} className="h-7 px-3 text-xs">
                Usar dirección
            </Button>
        </form>
    );
}

/**
 * Qué foco Hue controla el dock: buscarlo por Bluetooth o escribir su dirección. Se guarda en los
 * ajustes y el servicio se relanza con él (ver useHue); sin elegir, usa MY_DOCK_HUE_ADDRESS.
 */
export function HueBulbSettings() {
    const hue = useSettingsStore((s) => s.hue);
    const setHue = useSettingsStore((s) => s.setHue);
    const status = useHueStore((s) => s.status);
    const message = useHueStore((s) => s.message);
    const connected = useHueStore((s) => (s.status === "connected" ? s.state : null));
    const [scanning, setScanning] = useState(false);
    const [found, setFound] = useState<HueDevice[] | null>(null);
    const [scanError, setScanError] = useState<string | null>(null);

    const api = window.dockApi?.hue;
    if (!api) return null;

    const scan = async () => {
        setScanning(true);
        setScanError(null);
        try {
            const result = await api.scan();
            setFound(result.devices);
            setScanError(result.ok ? null : (result.error ?? "No se pudo buscar"));
        } catch {
            setFound([]);
            setScanError("No se pudo buscar");
        } finally {
            setScanning(false);
        }
    };

    const use = (address: string, name: string | null) => setHue({ address, name });

    // El que se usa ahora: el elegido o, sin elegir, el de la variable de entorno (si conectó)
    const current = hue.address ?? connected?.address ?? null;
    const currentName = (connected && connected.address === current ? connected.name : null) ?? hue.name;
    const st = STATUS[status];
    const hint = current
        ? `${current}${hue.address ? "" : " · de la variable de entorno"}`
        : "Sin elegir: búscalo o escribe su dirección";
    // Un foco conectado (al dock o a la app de Hue) no se anuncia: no sale en la búsqueda
    const connectedMissing = connected?.address && found && !found.some((d) => d.address === connected.address);

    return (
        <SettingsGroup title="Foco Hue" from="Widgets" action={<Chip size="sm" variant="soft" color={st.color}>{st.label}</Chip>}>
            <SettingsRow label={current ? (currentName ?? "Foco Hue") : "Ningún foco elegido"} hint={hint} icon={Bluetooth}>
                <Button size="sm" variant="secondary" onPress={() => void scan()} isDisabled={scanning} className="h-7 gap-1.5 px-3 text-xs">
                    {scanning ? <LoaderCircle className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
                    {scanning ? "Buscando…" : "Buscar focos"}
                </Button>
                {hue.address && (
                    <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label="Olvidar el foco elegido"
                        onPress={() => setHue({ address: null, name: null })}
                        className="size-7 min-w-0 text-pill-fg/40 hover:text-red-400"
                    >
                        <X className="size-3.5" />
                    </Button>
                )}
            </SettingsRow>

            {status === "unavailable" && message && (
                <p className="flex items-start gap-1.5 px-3 py-2 text-[11px] text-amber-500">
                    <AlertCircle className="mt-px size-3 shrink-0" />
                    {message}
                </p>
            )}

            {scanning && (
                <p className="px-3 py-2.5 text-[11px] text-pill-fg/45">
                    Buscando focos cercanos durante unos 10 segundos. Deja el foco encendido.
                </p>
            )}

            {!scanning && found && (
                <>
                    {found.map((device) => (
                        <DeviceRow
                            key={device.address}
                            device={device}
                            selected={device.address === current}
                            onUse={() => use(device.address, device.name)}
                        />
                    ))}
                    {(found.length === 0 || scanError || connectedMissing) && (
                        <p className="px-3 py-2.5 text-[11px] leading-relaxed text-pill-fg/45">
                            {scanError && <span className="block text-amber-500">{scanError}</span>}
                            {connectedMissing
                                ? "El foco conectado ahora no sale en la búsqueda porque ya lo está usando el dock."
                                : found.length === 0 && !scanError &&
                                  "No se encontró ningún foco. Comprueba que esté encendido y cerca, y cierra la app de Hue en el móvil: mientras está conectada, el foco no se anuncia."}
                        </p>
                    )}
                </>
            )}

            <ManualAddress onSave={(address) => use(address, null)} />
        </SettingsGroup>
    );
}
