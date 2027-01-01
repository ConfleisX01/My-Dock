import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bluetooth, BluetoothOff, Check, ChevronRight, EthernetPort, Globe, Lock, LogOut, Mic, MicOff, MonitorPause, Moon, Power, RotateCcw, Settings, Sun, Wifi, WifiOff } from "lucide-react";
import { VolumeIcon } from "@/components/media/Volume";
import { networkText } from "@/lib/topbar";
import { useMediaStore } from "@/stores/media.store";
import type { SystemAction } from "@/types/search";
import type { AudioDevice, AudioDevices, NetworkState, RadioKind, RadiosState } from "@/types/topbar";
import { useThrottle } from "./hooks";
import { BarSlider } from "./Slider";

const quick = () => window.dockApi?.quick;

type Expanded = "output" | "input" | "power" | null;

/** Lo que pide confirmar antes de hacerlo (cierra todo lo que tengas abierto) */
const CONFIRM: Partial<Record<SystemAction, string>> = {
    signout: "¿Cerrar la sesión ahora?",
    restart: "¿Reiniciar ahora?",
    shutdown: "¿Apagar ahora?",
};

const POWER: { action: SystemAction; label: string; icon: typeof Power }[] = [
    { action: "sleep", label: "Suspender", icon: Moon },
    { action: "signout", label: "Cerrar sesión…", icon: LogOut },
    { action: "restart", label: "Reiniciar…", icon: RotateCcw },
    { action: "shutdown", label: "Apagar…", icon: Power },
];

/** El icono de la red en la barra y en su botón */
export function NetworkIcon({ network, className }: { network: NetworkState | null; className: string }) {
    if (!network || network.kind === "none") return <WifiOff className={className} />;
    if (network.kind === "ethernet") return network.internet ? <EthernetPort className={className} /> : <Globe className={`${className} opacity-60`} />;
    return <Wifi className={`${className} ${network.internet ? "" : "opacity-60"}`} />;
}

/**
 * Ajustes rápidos, como el menú del sistema de GNOME: arriba la Configuración del dock, el
 * salvapantallas (el reloj en grande, sin bloquear el equipo), bloquear y apagar; luego el volumen y el micrófono (con su lista de dispositivos) y los interruptores de la
 * red, el Wi-Fi, el Bluetooth y el modo oscuro
 */
export function QuickPanel({ network, onClose }: { network: NetworkState | null; onClose: () => void }) {
    const volume = useMediaStore((s) => s.volume);
    const [devices, setDevices] = useState<AudioDevices | null>(null);
    const [radios, setRadios] = useState<RadiosState | null>(null);
    const [dark, setDark] = useState<boolean | null>(null);
    const [expanded, setExpanded] = useState<Expanded>(null);
    const [confirm, setConfirm] = useState<SystemAction | null>(null);
    const [busy, setBusy] = useState<RadioKind | null>(null);

    const reloadAudio = useCallback(() => void quick()?.audio().then(setDevices, () => undefined), []);
    useEffect(() => {
        window.dockApi?.mediaCommand("volume-get");
        reloadAudio();
        void quick()?.radios().then(setRadios, () => undefined);
        void quick()?.darkMode().then(setDark, () => undefined);
        // Otra salida (unos auriculares que se conectan): la lista cambia
        return window.dockApi?.onAudioDevice?.(reloadAudio);
    }, [reloadAudio]);

    const sendVolume = useThrottle((level: number) => window.dockApi?.mediaCommand(`volume-set ${level}`), 60);
    const sendMic = useThrottle((level: number) => void quick()?.setMicrophone({ level }), 80);

    const level = volume?.muted ? 0 : (volume?.level ?? 0);
    const mic = devices?.mic ?? null;
    const toggle = (which: Expanded) => {
        setExpanded((e) => (e === which ? null : which));
        setConfirm(null);
    };

    const setRadio = (kind: RadioKind, on: boolean) => {
        setBusy(kind);
        setRadios((r) => (r ? { ...r, [kind]: on } : r));
        void quick()
            ?.setRadio(kind, on)
            .then(() => quick()?.radios())
            .then((r) => r && setRadios(r), () => undefined)
            .finally(() => setBusy(null));
    };
    const setDarkMode = (next: boolean) => {
        setDark(next);
        void quick()?.setDarkMode(next);
        // El dock cambia también su tema si va en Claro u Oscuro (lo guarda él)
        window.dockApi?.topbar?.request({ type: "theme-dark", dark: next });
    };
    const chooseDevice = (device: AudioDevice) => {
        if (device.default) return;
        void quick()?.setDefaultDevice(device.id).then(reloadAudio);
    };
    const power = (action: SystemAction) => {
        if (CONFIRM[action] && confirm !== action) {
            setConfirm(action);
            return;
        }
        onClose();
        void window.dockApi?.search?.system(action);
    };

    return (
        <div className="flex flex-col gap-3 p-3">
            {/* Arriba: la red en pocas palabras y los botones de siempre */}
            <div className="flex items-center gap-1.5">
                <p className="min-w-0 flex-1 truncate px-1 text-[12px] text-pill-fg/60">{networkText(network)}</p>
                <RoundButton label="Configuración del dock" onPress={() => {
                    onClose();
                    void window.dockApi?.settings?.open();
                }}>
                    <Settings className="size-4" />
                </RoundButton>
                {window.dockApi?.saver && (
                    <RoundButton label="Salvapantallas (sin bloquear el equipo)" onPress={() => {
                        onClose();
                        void window.dockApi?.saver?.show();
                    }}>
                        <MonitorPause className="size-4" />
                    </RoundButton>
                )}
                <RoundButton label="Bloquear" onPress={() => power("lock")}>
                    <Lock className="size-4" />
                </RoundButton>
                <RoundButton label="Apagar o cerrar la sesión" active={expanded === "power"} onPress={() => toggle("power")}>
                    <Power className="size-4" />
                </RoundButton>
            </div>

            <Expand open={expanded === "power"}>
                <div className="flex flex-col gap-0.5 rounded-2xl bg-pill-fg/6 p-1.5">
                    {POWER.map(({ action, label, icon: Icon }) => {
                        const asking = confirm === action;
                        return (
                            <button
                                key={action}
                                type="button"
                                onClick={() => power(action)}
                                className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors ${asking ? "bg-red-500/85 text-white" : "hover:bg-pill-fg/10"}`}
                            >
                                <Icon className="size-4 shrink-0" />
                                <span className="flex-1">{asking ? CONFIRM[action] : label}</span>
                                {asking && <span className="text-[11px] opacity-85">Pulsa otra vez</span>}
                            </button>
                        );
                    })}
                </div>
            </Expand>

            {/* Volumen de salida y su lista */}
            <div className="flex items-center gap-2">
                <RoundButton
                    label={volume?.muted ? "Quitar silencio" : "Silenciar"}
                    active={volume?.muted ?? false}
                    onPress={() => {
                        if (volume) useMediaStore.getState().setVolume({ ...volume, muted: !volume.muted });
                        window.dockApi?.mediaCommand("mute");
                    }}
                >
                    <VolumeIcon volume={volume} className="size-4" />
                </RoundButton>
                <BarSlider
                    label="Volumen"
                    value={level}
                    onChange={(next) => {
                        useMediaStore.getState().setVolume({ level: next, muted: false });
                        sendVolume(next);
                    }}
                />
                <RoundButton label="Salida de audio" active={expanded === "output"} onPress={() => toggle("output")} disabled={!devices?.output.length}>
                    <ChevronRight className={`size-4 transition-transform ${expanded === "output" ? "rotate-90" : ""}`} />
                </RoundButton>
            </div>
            <Expand open={expanded === "output"}>
                <DeviceList title="Salida de audio" list={devices?.output ?? []} onChoose={chooseDevice} />
            </Expand>

            {/* Micrófono (si hay uno) */}
            {mic && (
                <>
                    <div className="flex items-center gap-2">
                        <RoundButton
                            label={mic.muted ? "Activar el micrófono" : "Silenciar el micrófono"}
                            active={mic.muted}
                            onPress={() => {
                                setDevices((d) => (d?.mic ? { ...d, mic: { ...d.mic, muted: !mic.muted } } : d));
                                void quick()?.setMicrophone({ muted: !mic.muted });
                            }}
                        >
                            {mic.muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                        </RoundButton>
                        <BarSlider
                            label="Micrófono"
                            value={mic.muted ? 0 : mic.level}
                            onChange={(next) => {
                                setDevices((d) => (d?.mic ? { ...d, mic: { level: next, muted: false } } : d));
                                sendMic(next);
                            }}
                        />
                        <RoundButton label="Entrada de audio" active={expanded === "input"} onPress={() => toggle("input")} disabled={!devices?.input.length}>
                            <ChevronRight className={`size-4 transition-transform ${expanded === "input" ? "rotate-90" : ""}`} />
                        </RoundButton>
                    </div>
                    <Expand open={expanded === "input"}>
                        <DeviceList title="Entrada de audio" list={devices?.input ?? []} onChoose={chooseDevice} />
                    </Expand>
                </>
            )}

            {/* Interruptores, de dos en dos */}
            <div className="grid grid-cols-2 gap-2">
                <Toggle
                    label={network?.kind === "wifi" ? "Wi-Fi" : network?.kind === "cellular" ? "Datos móviles" : network?.kind === "ethernet" ? "Ethernet" : "Red"}
                    detail={network?.kind === "none" || !network ? "Sin conexión" : (network.name ?? (network.internet ? "Conectado" : "Sin internet"))}
                    on={!!network && network.kind !== "none"}
                    icon={<NetworkIcon network={network} className="size-4" />}
                    onPress={() => {
                        onClose();
                        void window.dockApi?.search?.system("ms-settings:network-status");
                    }}
                />
                {radios?.wifi != null && network?.kind !== "wifi" && (
                    <Toggle label="Wi-Fi" detail={radios.wifi ? "Encendido" : "Apagado"} on={radios.wifi} busy={busy === "wifi"} icon={radios.wifi ? <Wifi className="size-4" /> : <WifiOff className="size-4" />} onPress={() => setRadio("wifi", !radios.wifi)} />
                )}
                {radios?.bluetooth != null && (
                    <Toggle
                        label="Bluetooth"
                        detail={radios.bluetooth ? "Encendido" : "Apagado"}
                        on={radios.bluetooth}
                        busy={busy === "bluetooth"}
                        icon={radios.bluetooth ? <Bluetooth className="size-4" /> : <BluetoothOff className="size-4" />}
                        onPress={() => setRadio("bluetooth", !radios.bluetooth)}
                    />
                )}
                {dark !== null && (
                    <Toggle label="Modo oscuro" detail="Windows y el dock" on={dark} icon={dark ? <Moon className="size-4" /> : <Sun className="size-4" />} onPress={() => setDarkMode(!dark)} />
                )}
            </div>
        </div>
    );
}

export function RoundButton({ label, onPress, active = false, disabled = false, children }: { label: string; onPress: () => void; active?: boolean; disabled?: boolean; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={active}
            disabled={disabled}
            onClick={onPress}
            className={`flex size-8 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-35 ${active ? "bg-pill-fg/20" : "bg-pill-fg/8 hover:bg-pill-fg/14"}`}
        >
            {children}
        </button>
    );
}

/** Interruptor grande de dos líneas (los de GNOME): con el color de acento si está encendido */
function Toggle({ label, detail, on, icon, onPress, busy = false }: { label: string; detail: string; on: boolean; icon: ReactNode; onPress: () => void; busy?: boolean }) {
    return (
        <button
            type="button"
            aria-pressed={on}
            onClick={onPress}
            disabled={busy}
            className={`flex min-w-0 items-center gap-2.5 rounded-full py-2 pl-3 pr-3.5 text-left transition-colors duration-200 ${
                on ? "bg-pill-accent text-pill-on-accent" : "bg-pill-fg/8 hover:bg-pill-fg/14"
            } ${busy ? "opacity-70" : ""}`}
        >
            <span className="shrink-0">{icon}</span>
            <span className="min-w-0 leading-tight">
                <span className="block truncate text-[13px] font-semibold">{label}</span>
                <span className={`block truncate text-[11px] ${on ? "opacity-80" : "text-pill-fg/55"}`}>{detail}</span>
            </span>
        </button>
    );
}

function DeviceList({ title, list, onChoose }: { title: string; list: AudioDevice[]; onChoose: (device: AudioDevice) => void }) {
    return (
        <div className="flex flex-col gap-0.5 rounded-2xl bg-pill-fg/6 p-1.5">
            <p className="px-2 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wide text-pill-fg/50">{title}</p>
            {list.map((device) => (
                <button
                    key={device.id}
                    type="button"
                    aria-pressed={device.default}
                    onClick={() => onChoose(device)}
                    className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-pill-fg/10"
                >
                    <span className="min-w-0 flex-1 truncate">{device.name}</span>
                    {device.default && <Check className="size-4 shrink-0 text-pill-accent" />}
                </button>
            ))}
        </div>
    );
}

/** Lo que se despliega dentro del menú (la lista de salidas, el menú de apagar): crece y se encoge */
export function Expand({ open, children }: { open: boolean; children: ReactNode }) {
    return (
        <AnimatePresence initial={false}>
            {open && (
                <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ type: "spring", stiffness: 480, damping: 40 }}
                    className="-my-1.5 overflow-hidden py-1.5"
                >
                    {children}
                </motion.div>
            )}
        </AnimatePresence>
    );
}
