import { useEffect, useState, type KeyboardEvent } from "react";
import {
    Bell, CalendarDays, ClipboardList, Search, Clock, Cloud, Component, Gamepad2, Keyboard, Moon, Music, Settings, Timer, TriangleAlert, X,
    type LucideIcon,
} from "lucide-react";
import { Button } from "@heroui/react";
import {
    acceleratorFrom, altGrConflict, SHORTCUT_ACTIONS, shortcutKeys, type ShortcutAction, type ShortcutStatus,
} from "@/lib/shortcuts";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useSettingsStore } from "@/stores/settings.store";
import { useShortcutStatusStore } from "@/stores/shortcut-status.store";
import { PageActions, ResetButton, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const ICONS: Record<ShortcutAction, LucideIcon> = {
    keyboard: Keyboard,
    notifications: Bell,
    player: Music,
    launcher: Gamepad2,
    productivity: Component,
    weather: Cloud,
    calendar: CalendarDays,
    clock: Clock,
    settings: Settings,
    dnd: Moon,
    timer: Timer,
    clipboard: ClipboardList,
    palette: Search,
};

const STATUS_TEXT: Partial<Record<ShortcutStatus, string>> = {
    taken: "En uso por otra app",
    invalid: "No válido",
    duplicate: "Repetido en otra acción",
};

function Keys({ accelerator }: { accelerator: string }) {
    return (
        <span className="flex items-center gap-1">
            {shortcutKeys(accelerator).map((key, i) => (
                <kbd
                    key={i}
                    className="min-w-5 rounded-md border border-pill-fg/15 bg-pill-fg/5 px-1.5 py-0.5 text-center font-sans text-[10px] font-medium text-pill-fg/80"
                >
                    {key}
                </kbd>
            ))}
        </span>
    );
}

/**
 * Botón que graba un atajo: al pulsarlo espera la combinación. Escape cancela y Retroceso/Supr
 * lo quita. Mientras graba, los atajos del dock se sueltan para que la pulsación llegue aquí.
 */
function ShortcutRecorder({ label, value, onChange }: {
    label: string;
    value: string | null;
    onChange: (accelerator: string | null) => void;
}) {
    const [recording, setRecording] = useState(false);
    const [message, setMessage] = useState<string | null>(null);

    useEffect(() => {
        if (!recording) return;
        void window.dockApi?.suspendShortcuts?.(true);
        return () => {
            // Si cambió el atajo, useShortcuts registra el mapa nuevo justo después (mismo commit)
            void window.dockApi?.suspendShortcuts?.(false).then(useShortcutStatusStore.getState().setStatus);
        };
    }, [recording]);

    const stop = () => {
        setRecording(false);
        setMessage(null);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (!recording) {
            // Sin grabar se comporta como un botón; el resto (Escape...) sigue su camino
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setRecording(true);
            }
            return;
        }
        const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
        if (plain && e.key === "Tab") return stop(); // deja seguir navegando

        // Nada de esto debe llegar a Configuración (Escape la cerraría) ni al modo teclado
        e.preventDefault();
        e.stopPropagation();

        if (plain && e.key === "Escape") return stop();
        if (plain && (e.key === "Backspace" || e.key === "Delete")) {
            onChange(null);
            return stop();
        }

        const result = acceleratorFrom(e.nativeEvent);
        if (result.kind === "done") {
            onChange(result.accelerator);
            stop();
        } else if (result.kind === "needs-modifier") {
            setMessage("Añade Ctrl, Alt o Win");
        } else if (result.kind === "unsupported") {
            setMessage("Esa tecla no se puede usar");
        }
    };

    return (
        <div className="flex items-center gap-1">
            {/* No es un <Button> de HeroUI a propósito: react-aria trata Enter/Espacio como pulsación
                y detiene la propagación de las teclas, y aquí hay que recibirlas todas tal cual */}
            <div
                role="button"
                tabIndex={0}
                aria-label={recording ? `Grabando atajo de ${label}: pulsa la combinación` : `Cambiar atajo de ${label}`}
                aria-pressed={recording}
                onClick={() => (recording ? stop() : setRecording(true))}
                onKeyDown={onKeyDown}
                onBlur={stop}
                className={`flex h-7 min-w-28 cursor-pointer select-none items-center justify-center rounded-lg px-2 text-[11px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                    recording
                        ? "bg-pill-accent/15 text-pill-fg ring-1 ring-pill-accent"
                        : "bg-pill-fg/5 text-pill-fg/60 hover:bg-pill-fg/10"
                }`}
            >
                {recording ? (
                    <span className="animate-pulse">{message ?? "Pulsa la combinación…"}</span>
                ) : value ? (
                    <Keys accelerator={value} />
                ) : (
                    "Sin atajo"
                )}
            </div>
            {value && !recording && (
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`Quitar atajo de ${label}`}
                    onPress={() => onChange(null)}
                    className="size-6 min-w-0 text-pill-fg/30 hover:text-red-400"
                >
                    <X className="size-3.5" />
                </Button>
            )}
        </div>
    );
}

function ShortcutRow({ action, label, hint }: (typeof SHORTCUT_ACTIONS)[number]) {
    const value = useSettingsStore((s) => s.shortcuts[action]);
    const setShortcut = useSettingsStore((s) => s.setShortcut);
    const status = useShortcutStatusStore((s) => s.status[action]);
    const problem = value && status ? STATUS_TEXT[status] : undefined;
    const altGr = value && altGrConflict(value);

    return (
        <SettingsRow label={label} hint={hint} icon={ICONS[action]}>
            {(problem || altGr) && (
                <span
                    className="flex items-center gap-1 text-[10px] text-amber-500"
                    title={altGr && !problem ? "En teclados en español Ctrl+Alt equivale a AltGr: ya no podrías escribir el carácter de esa tecla" : undefined}
                >
                    <TriangleAlert className="size-3" />
                    {problem ?? "Choca con AltGr"}
                </span>
            )}
            <ShortcutRecorder label={label} value={value} onChange={(accelerator) => setShortcut(action, accelerator)} />
        </SettingsRow>
    );
}

const KEYS_HELP: [string, string][] = [
    ["Tab / Mayús+Tab", "Pasar de una píldora a otra"],
    ["Enter / Espacio", "Abrir o cerrar la píldora"],
    ["Escape", "Cerrar la píldora; sin nada abierto, volver a tu app"],
];

/** Win+1…9 para las apps de la barra: solo con la barra de apps como barra de tareas */
function AppBarKeys() {
    const { available, state, update } = useTaskbar();
    if (!available || !state) return null;
    const off = !state.settings.enabled;

    return (
        <SettingsGroup title="Barra de apps">
            <SettingsRow
                label="Win+1 a Win+9"
                hint={
                    off
                        ? "Necesita la barra de apps como barra de tareas (en Barra de apps)"
                        : "Abren las apps de la barra en su orden (con Mayús, otra ventana). Sin esto, son de la barra de Windows"
                }
                icon={Keyboard}
                isDisabled={off}
                from="Barra de tareas"
            >
                <SettingsSwitch
                    label="Win+1 a Win+9 abren las apps de la barra"
                    isSelected={state.settings.hotkeys}
                    isDisabled={off}
                    onChange={(hotkeys) => void update({ hotkeys })}
                />
            </SettingsRow>
        </SettingsGroup>
    );
}

export function KeyboardSection() {
    const resetShortcuts = useSettingsStore((s) => s.resetShortcuts);
    const available = useShortcutStatusStore((s) => s.available);

    return (
        <div className="flex flex-col gap-5">
            <PageActions>
                <ResetButton onPress={resetShortcuts} />
            </PageActions>

            {!available && (
                <p className="rounded-xl bg-pill-fg/5 px-3 py-2 text-[11px] text-pill-fg/50">
                    Los atajos solo funcionan en la app de escritorio (si acabas de actualizar, reinicia el dock).
                </p>
            )}

            <SettingsGroup title="Atajos globales" action={<span className="text-[10px] text-pill-fg/45">Funcionan aunque estés en otra app</span>}>
                {SHORTCUT_ACTIONS.map((a) => <ShortcutRow key={a.action} {...a} />)}
            </SettingsGroup>

            <AppBarKeys />

            <SettingsGroup title="Con el dock enfocado">
                {KEYS_HELP.map(([keys, what]) => (
                    <div key={keys} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <span className="text-pill-fg/70">{what}</span>
                        <span className="text-[11px] text-pill-fg/50">{keys}</span>
                    </div>
                ))}
            </SettingsGroup>

            <p className="text-center text-[10px] text-pill-fg/30">
                Un atajo global deja de llegar a las demás apps: usa combinaciones que no necesites en otras
            </p>
        </div>
    );
}
