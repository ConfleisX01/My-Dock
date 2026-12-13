import { Check, EyeOff, LayoutPanelTop, MonitorSmartphone, MoveRight, Power, RotateCcw, Sparkles } from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useDockDisplay } from "@/hooks/useDockDisplay";
import type { DisplayFallback, DockDisplay } from "@/types/display";
import type { TaskbarEdge } from "@/types/taskbar";
import { SectionHeader } from "./SectionHeader";
import { UpdateSettings } from "./UpdateSettings";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

const MAP_MAX_HEIGHT = 150;
const MAP_MAX_WIDTH = 600;

// Franja que marca dónde está la barra en el monitor que la tiene
const MARKERS: Record<TaskbarEdge, string> = {
    top: "inset-x-2 top-1.5 h-1",
    bottom: "inset-x-2 bottom-1.5 h-1",
    left: "inset-y-2 left-1.5 w-1",
    right: "inset-y-2 right-1.5 w-1",
};

// Distribución de los monitores tal como la tiene Windows; se elige uno haciendo clic
export function DisplayMap({ displays, selectedId, currentId, onSelect, marker = "top", subject = "Usar" }: {
    displays: DockDisplay[];
    selectedId: number | null;
    currentId: number | null;
    onSelect: (id: number) => void;
    /** Borde donde se pinta la franja del monitor actual (la barra del dock va arriba) */
    marker?: TaskbarEdge;
    /** Verbo de la etiqueta de cada monitor ("Usar <monitor>") */
    subject?: string;
}) {
    const minX = Math.min(...displays.map((d) => d.bounds.x));
    const minY = Math.min(...displays.map((d) => d.bounds.y));
    const maxX = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width));
    const maxY = Math.max(...displays.map((d) => d.bounds.y + d.bounds.height));
    // Escala para que todo quepa en el mapa, sea cual sea la distribución
    const scale = Math.min(MAP_MAX_HEIGHT / (maxY - minY), MAP_MAX_WIDTH / (maxX - minX));
    const width = (maxX - minX) * scale;
    const height = (maxY - minY) * scale;

    return (
        <div className="flex justify-center rounded-xl bg-pill-fg/[0.03] px-4 py-5">
            <div className="relative shrink-0" style={{ width, height }}>
                {displays.map((d, i) => {
                    const selected = selectedId === d.id;
                    const here = currentId === d.id;
                    return (
                        <Button
                            key={d.id}
                            variant="ghost"
                            onPress={() => onSelect(d.id)}
                            aria-label={`${subject} ${d.label}`}
                            aria-pressed={selected}
                            className={`absolute h-auto min-w-0 flex-col justify-center gap-0.5 rounded-lg border-2 p-1 text-center transition-colors ${
                                selected
                                    ? "border-pill-accent bg-pill-accent/15"
                                    : "border-pill-fg/10 bg-pill-fg/5 hover:border-pill-fg/30"
                            }`}
                            style={{
                                left: (d.bounds.x - minX) * scale + 3,
                                top: (d.bounds.y - minY) * scale + 3,
                                width: d.bounds.width * scale - 6,
                                height: d.bounds.height * scale - 6,
                            }}
                        >
                            {/* Franja: dónde aparecería la barra */}
                            {here && <span className={`absolute ${MARKERS[marker]} rounded-full bg-pill-fg/70`} />}
                            <span className="text-xl font-semibold tabular-nums text-pill-fg/80">{i + 1}</span>
                            <span className="max-w-full truncate px-1 text-[10px] font-normal text-pill-fg/50">{d.label}</span>
                        </Button>
                    );
                })}
            </div>
        </div>
    );
}

function DisplayRow({ display, index, selected, here, onSelect }: {
    display: DockDisplay;
    index: number;
    selected: boolean;
    here: boolean;
    onSelect: () => void;
}) {
    return (
        <SettingsRow
            label={`${index + 1}. ${display.label}`}
            hint={`${display.width} × ${display.height} · escala ${Math.round(display.scaleFactor * 100)}%`}
            icon={MonitorSmartphone}
        >
            {display.primary && <Chip size="sm" variant="secondary">Principal</Chip>}
            {here && <Chip size="sm" variant="soft" color="success">Dock aquí</Chip>}
            <Button
                size="sm"
                variant={selected ? "secondary" : "ghost"}
                onPress={onSelect}
                isDisabled={selected}
                className="h-7 gap-1 px-3 text-xs"
            >
                {selected ? <><Check className="size-3.5" /> Elegido</> : "Usar"}
            </Button>
        </SettingsRow>
    );
}

export function DisplaySection() {
    const { available, state, login, update, setOpenAtLogin } = useDockDisplay();

    if (!available) {
        return (
            <div className="flex flex-col gap-4">
                <SectionHeader title="Pantalla" description="Monitor del dock e inicio con Windows" />
                <p className="py-10 text-center text-xs text-pill-fg/40">Disponible solo en la app de escritorio</p>
            </div>
        );
    }

    if (!state) return <p className="py-10 text-center text-xs text-pill-fg/40">Cargando pantallas…</p>;

    const { settings, displays, currentId } = state;
    const auto = settings.displayId === null;
    // El monitor elegido no está conectado ahora mismo
    const missing = !auto && !displays.some((d) => d.id === settings.displayId);

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Pantalla"
                description="En qué monitor vive el dock y cómo reacciona a los cambios de pantalla"
                action={
                    currentId === null ? (
                        <Chip size="sm" variant="soft" color="warning">Oculto: esperando al monitor</Chip>
                    ) : undefined
                }
            />

            <DisplayMap
                displays={displays}
                selectedId={settings.displayId}
                currentId={currentId}
                onSelect={(displayId) => update({ displayId })}
            />

            <SettingsGroup title="Monitor">
                <SettingsRow
                    label="Automático"
                    hint="El primer monitor secundario; el principal si solo hay uno"
                    icon={Sparkles}
                >
                    <Button
                        size="sm"
                        variant={auto ? "secondary" : "ghost"}
                        onPress={() => update({ displayId: null })}
                        isDisabled={auto}
                        className="h-7 gap-1 px-3 text-xs"
                    >
                        {auto ? <><Check className="size-3.5" /> Elegido</> : "Usar"}
                    </Button>
                </SettingsRow>
                {displays.map((d, i) => (
                    <DisplayRow
                        key={d.id}
                        display={d}
                        index={i}
                        selected={settings.displayId === d.id}
                        here={currentId === d.id}
                        onSelect={() => update({ displayId: d.id })}
                    />
                ))}
                {missing && (
                    <SettingsRow
                        label={settings.displayLabel ?? "Monitor elegido"}
                        hint="Desconectado o apagado"
                        icon={MonitorSmartphone}
                        isDisabled
                    >
                        <Chip size="sm" variant="soft" color="warning">Sin conexión</Chip>
                    </SettingsRow>
                )}
            </SettingsGroup>

            <SettingsGroup title="Cuando cambian las pantallas">
                <SettingsRow
                    label="Si el monitor se desconecta"
                    hint={settings.fallback === "move" ? "El dock pasa a otro monitor disponible" : "El dock se oculta hasta que vuelva"}
                    icon={settings.fallback === "move" ? MoveRight : EyeOff}
                    isDisabled={auto}
                >
                    <Segmented<DisplayFallback>
                        label="Qué hacer si el monitor se desconecta"
                        value={settings.fallback}
                        isDisabled={auto}
                        onChange={(fallback) => update({ fallback })}
                        options={[
                            { value: "move", label: "Moverlo" },
                            { value: "hide", label: "Ocultarlo" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow
                    label="Volver al reconectarlo"
                    hint="Regresa al monitor elegido en cuanto esté disponible"
                    icon={RotateCcw}
                    isDisabled={auto || settings.fallback === "hide"}
                >
                    <SettingsSwitch
                        label="Volver al monitor elegido al reconectarlo"
                        isSelected={settings.returnOnReconnect}
                        isDisabled={auto || settings.fallback === "hide"}
                        onChange={(returnOnReconnect) => update({ returnOnReconnect })}
                    />
                </SettingsRow>
                <SettingsRow
                    label="Respetar la barra de tareas"
                    hint="Desactívalo si el monitor no tiene barra o la ocultas"
                    icon={LayoutPanelTop}
                >
                    <SettingsSwitch
                        label="Respetar la barra de tareas"
                        isSelected={settings.respectTaskbar}
                        onChange={(respectTaskbar) => update({ respectTaskbar })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Sistema">
                <SettingsRow
                    label="Iniciar con Windows"
                    hint={
                        login?.unavailable ??
                        (login?.dev ? "Arrancará la versión compilada (npm run build), no el modo desarrollo" : "Abre el dock al iniciar sesión")
                    }
                    icon={Power}
                >
                    <SettingsSwitch
                        label="Iniciar con Windows"
                        isSelected={login?.openAtLogin ?? false}
                        isDisabled={!login || Boolean(login.unavailable)}
                        onChange={setOpenAtLogin}
                    />
                </SettingsRow>
            </SettingsGroup>

            <UpdateSettings />
        </div>
    );
}
