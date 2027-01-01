import { CalendarDays, Cctv, Cpu, Grid2x2, Keyboard, Layers, Lightbulb, Maximize2, Package, PanelBottom, PanelTop, Ruler, Shapes, Sparkles, Timer, Wallet, type LucideIcon } from "lucide-react";
import { Chip } from "@heroui/react";
import { useTopBar } from "@/hooks/useTopBar";
import { DEFAULT_TOP_BAR, useSettingsStore, type TopBarSettings, type TopBarSize } from "@/stores/settings.store";
import { GoTo, PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

type ShowKey = Exclude<keyof TopBarSettings, "size">;

interface ShowItem {
    key: ShowKey;
    label: string;
    hint: string;
    icon: LucideIcon;
    /** Solo con esto a la vista */
    needs?: ShowKey;
}

const LEFT: ShowItem[] = [
    { key: "workspaces", label: "Escritorios virtuales", hint: "Un punto por escritorio. Clic: la vista de tareas; la rueda cambia de escritorio", icon: Layers },
];

const CLOCK: ShowItem[] = [
    { key: "date", label: "Fecha", hint: "Junto a la hora: «lun 29 dic»", icon: CalendarDays },
    { key: "seconds", label: "Segundos", hint: "La hora con segundos", icon: Timer },
];

const RIGHT: ShowItem[] = [
    { key: "stats", label: "CPU, memoria y red", hint: "En vivo; clic: el detalle", icon: Cpu },
    { key: "keyboard", label: "Idioma del teclado", hint: "Solo si tienes más de uno; clic: cambiarlo", icon: Keyboard },
    { key: "packages", label: "Paquetes", hint: "Cuántos van en camino; clic: la lista", icon: Package },
    { key: "expenses", label: "Gastos", hint: "Lo gastado del mes; clic: el resumen", icon: Wallet },
    { key: "hue", label: "Foco Hue", hint: "Encenderlo y su brillo; el dock mantiene la conexión aunque su píldora esté oculta", icon: Lightbulb },
    { key: "camera", label: "Cámara de la entrada", hint: "Si está configurada en Paquetes; clic: la imagen en vivo", icon: Cctv },
    { key: "ai", label: "IA local", hint: "Un botón que ejecuta tu script de la IA (Configuración › IA local) y un menú con su respuesta", icon: Sparkles },
    {
        key: "tray",
        label: "Iconos en segundo plano",
        hint: "Los de la bandeja de Windows, en una lista que se despliega: su nombre, lo que dicen y sus opciones a un clic",
        icon: Shapes,
    },
    {
        key: "trayInline",
        label: "También sueltos en la barra",
        hint: "Los que Windows tiene a la vista, como en su barra (la lista sigue teniéndolos todos)",
        icon: Grid2x2,
        needs: "tray",
    },
];

function ShowGroup({ title, items, isDisabled }: { title: string; items: ShowItem[]; isDisabled: boolean }) {
    const topBar = useSettingsStore((s) => s.topBar);
    const setTopBar = useSettingsStore((s) => s.setTopBar);
    return (
        <SettingsGroup title={title}>
            {items.map(({ key, label, hint, icon, needs }) => {
                const disabled = isDisabled || (needs !== undefined && !topBar[needs]);
                return (
                    <SettingsRow key={key} label={label} hint={hint} icon={icon} isDisabled={disabled}>
                        <SettingsSwitch
                            label={`${label} en la barra superior`}
                            isSelected={topBar[key]}
                            isDisabled={disabled}
                            onChange={(on) => setTopBar({ [key]: on } as Partial<TopBarSettings>)}
                        />
                    </SettingsRow>
                );
            })}
        </SettingsGroup>
    );
}

/**
 * Configuración › Barra superior: la franja de arriba del monitor principal, como la de Ubuntu.
 * Va siempre en ese monitor, en la ventana del escritorio con los widgets y la barra de tareas.
 * Lo que necesita Rust (activarla, reservar su sitio) se guarda allí; lo que enseña, con el resto
 * de los ajustes del dock.
 */
export function TopBarSection() {
    const { available, state, update } = useTopBar();
    const topBar = useSettingsStore((s) => s.topBar);
    const setTopBar = useSettingsStore((s) => s.setTopBar);
    const settings = state?.settings;
    const off = available && !settings?.enabled;

    return (
        <div className="flex flex-col gap-4 pb-1">
            <PageActions>
                {state?.currentId != null && <Chip size="sm" variant="soft">A la vista</Chip>}
                <ResetButton onPress={() => setTopBar(DEFAULT_TOP_BAR)} />
            </PageActions>

            <p className="px-1 text-xs leading-relaxed text-pill-fg/60">
                Una franja fina arriba del monitor, como la de Ubuntu: Actividades y tus escritorios a la izquierda, la hora en el centro (con el
                calendario, la música y tus avisos) y a la derecha tus módulos, los iconos en segundo plano, la configuración del dock y los
                ajustes rápidos: volumen, red, Bluetooth, modo oscuro y apagar.
            </p>
            {!available && <p className="px-1 text-xs text-amber-500">Solo en la app de escritorio: aquí se guarda lo que enseña, pero no hay barra que mostrar.</p>}

            {available && !settings ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Cargando la barra superior…</p>
            ) : (
                <>
                    <SettingsGroup title="Barra superior">
                        {settings && (
                            <SettingsRow label="Mostrar la barra superior" hint="Ocupa todo el ancho de arriba del monitor principal" icon={PanelTop}>
                                <SettingsSwitch label="Mostrar la barra superior" isSelected={settings.enabled} onChange={(enabled) => void update({ enabled })} />
                            </SettingsRow>
                        )}
                        {settings && (
                            <SettingsRow label="Reservar espacio" hint="Las ventanas maximizadas empiezan debajo de la barra" icon={Maximize2} isDisabled={off}>
                                <SettingsSwitch
                                    label="Reservar espacio para la barra superior"
                                    isSelected={settings.reserve}
                                    isDisabled={off}
                                    onChange={(reserve) => void update({ reserve })}
                                />
                            </SettingsRow>
                        )}
                        <SettingsRow label="Tamaño" icon={Ruler} isDisabled={off}>
                            <Segmented<TopBarSize>
                                label="Alto de la barra superior"
                                value={topBar.size}
                                isDisabled={off}
                                onChange={(size) => setTopBar({ size })}
                                options={[
                                    { value: "compact", label: "Compacta" },
                                    { value: "normal", label: "Normal" },
                                    { value: "large", label: "Grande" },
                                ]}
                            />
                        </SettingsRow>
                    </SettingsGroup>

                    <ShowGroup title="A la izquierda" items={LEFT} isDisabled={off} />
                    <ShowGroup title="Reloj" items={CLOCK} isDisabled={off} />
                    <ShowGroup title="A la derecha" items={RIGHT} isDisabled={off} />

                    <SettingsGroup title="Barra de tareas">
                        <SettingsRow
                            label="Sin repetir"
                            hint="En la barra de tareas de abajo solo quedan las apps, la papelera e Inicio; lo demás va aquí arriba"
                            icon={PanelBottom}
                        >
                            <GoTo section="bar">Barra de apps</GoTo>
                        </SettingsRow>
                    </SettingsGroup>
                </>
            )}
        </div>
    );
}
