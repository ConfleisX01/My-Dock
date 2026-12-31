import { AlignCenter, ArrowDownToLine, ChevronsUp, RectangleHorizontal, BatteryMedium, Clock, Eye, EyeOff, Keyboard, LayoutGrid, LayoutPanelLeft, Maximize2, Monitor, PanelBottom, PanelsTopLeft, Ruler, Search, Trash2, ZoomIn, type LucideIcon } from "lucide-react";
import { Chip } from "@heroui/react";
import { useDockDisplay } from "@/hooks/useDockDisplay";
import { useTaskbar } from "@/hooks/useTaskbar";
import { useAppsStore } from "@/stores/apps.store";
import type { AppBarMagnify, AppBarSettings, AppBarShape, AppBarSize, AppBarStartAt } from "@/types/apps";
import type { TaskbarAlign, TaskbarDodge, TaskbarEdge } from "@/types/taskbar";
import { AddFileButton, PinnedAppsGroups } from "./AppsSection";
import { DisplayMap } from "./DisplaySection";
import { GoTo, PageActions, Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

/** Aspecto de la barra: vale tanto dentro del dock como de barra de tareas */
function LookGroup() {
    const settings = useAppsStore((s) => s.settings);
    const setSettings = useAppsStore((s) => s.setSettings);

    return (
        <SettingsGroup title="Aspecto">
            <SettingsRow label="Mostrar la barra" icon={PanelBottom}>
                <SettingsSwitch label="Mostrar la barra de apps" isSelected={settings.visible} onChange={(visible) => setSettings({ visible })} />
            </SettingsRow>
            <SettingsRow label="Forma" hint="Notch: pegada al borde, como una pestaña que sale de él" icon={RectangleHorizontal} isDisabled={!settings.visible}>
                <Segmented<AppBarShape>
                    label="Forma de la barra"
                    value={settings.shape}
                    isDisabled={!settings.visible}
                    onChange={(shape) => setSettings({ shape })}
                    options={[
                        { value: "floating", label: "Flotante" },
                        { value: "notch", label: "Notch" },
                    ]}
                />
            </SettingsRow>
            <SettingsRow label="Tamaño de los iconos" icon={Ruler} isDisabled={!settings.visible}>
                <Segmented<AppBarSize>
                    label="Tamaño de los iconos"
                    value={settings.size}
                    isDisabled={!settings.visible}
                    onChange={(size) => setSettings({ size })}
                    options={[
                        { value: "sm", label: "Pequeño" },
                        { value: "md", label: "Mediano" },
                        { value: "lg", label: "Grande" },
                    ]}
                />
            </SettingsRow>
            <SettingsRow
                label="Lupa"
                hint="Los iconos cercanos al puntero crecen y los demás se apartan"
                icon={ZoomIn}
                isDisabled={!settings.visible}
            >
                <Segmented<AppBarMagnify>
                    label="Lupa"
                    value={settings.magnify}
                    isDisabled={!settings.visible}
                    onChange={(magnify) => setSettings({ magnify })}
                    options={[
                        { value: "off", label: "Sin lupa" },
                        { value: "soft", label: "Suave" },
                        { value: "strong", label: "Intensa" },
                    ]}
                />
            </SettingsRow>
            <SettingsRow
                label="Ocultar automáticamente"
                hint="Queda una pestaña fina; pasa el puntero por ella para mostrarla"
                icon={Eye}
                isDisabled={!settings.visible}
            >
                <SettingsSwitch
                    label="Ocultar la barra automáticamente"
                    isSelected={settings.autoHide}
                    isDisabled={!settings.visible}
                    onChange={(autoHide) => setSettings({ autoHide })}
                />
            </SettingsRow>
        </SettingsGroup>
    );
}

type ItemKey = "search" | "tray" | "clock" | "battery" | "trash" | "desktop";

const ITEMS: { key: ItemKey; label: string; hint: string; icon: LucideIcon }[] = [
    { key: "search", label: "Buscar", hint: "Junto a Inicio: abre el buscador del dock (bajo la barra superior, lo hace Actividades)", icon: Search },
    { key: "tray", label: "Iconos de la bandeja", hint: "Los de las apps, en la barra; los ocultos de Windows, en la flecha. Bajo la barra superior van en ella", icon: ChevronsUp },
    { key: "clock", label: "Reloj y fecha", hint: "Clic: el calendario y las notificaciones de Windows. No sale bajo la barra superior", icon: Clock },
    { key: "battery", label: "Batería", hint: "Solo si el equipo tiene. Clic: el ahorro de batería. Bajo la barra superior va en sus ajustes rápidos", icon: BatteryMedium },
    { key: "trash", label: "Papelera", hint: "Al final, junto a Inicio, como en Ubuntu. Clic: abrirla; clic derecho: vaciarla", icon: Trash2 },
    { key: "desktop", label: "Mostrar escritorio", hint: "Una franja fina al final de la barra", icon: Monitor },
];

/** Qué lleva la barra de tareas además de las apps (se guarda con el resto de la barra de apps) */
function ItemsGroup({ isDisabled, vertical }: { isDisabled: boolean; vertical: boolean }) {
    const settings = useAppsStore((s) => s.settings);
    const setSettings = useAppsStore((s) => s.setSettings);
    return (
        <SettingsGroup title="Elementos de la barra">
            <SettingsRow label="Botón de Inicio" hint="Al final queda junto a la papelera, como «Mostrar aplicaciones» en Ubuntu" icon={LayoutGrid} isDisabled={isDisabled}>
                <Segmented<AppBarStartAt>
                    label="Dónde va el botón de Inicio"
                    value={settings.startAt}
                    isDisabled={isDisabled}
                    onChange={(startAt) => setSettings({ startAt })}
                    options={[
                        { value: "start", label: vertical ? "Arriba" : "Izquierda" },
                        { value: "end", label: vertical ? "Abajo" : "Derecha" },
                    ]}
                />
            </SettingsRow>
            {ITEMS.map(({ key, label, hint, icon }) => (
                <SettingsRow key={key} label={label} hint={hint} icon={icon} isDisabled={isDisabled}>
                    <SettingsSwitch
                        label={`Mostrar ${label.toLowerCase()} en la barra de tareas`}
                        isSelected={settings[key]}
                        isDisabled={isDisabled}
                        onChange={(on) => setSettings({ [key]: on } as Partial<AppBarSettings>)}
                    />
                </SettingsRow>
            ))}
        </SettingsGroup>
    );
}

/**
 * Barra de apps: las apps fijadas, su aspecto y usarla como barra de tareas en cualquier monitor y
 * borde (antes, repartido entre Apps y Barra de tareas).
 */
export function BarSection() {
    const { available, state, update } = useTaskbar();
    const { state: display } = useDockDisplay();
    const autoHide = useAppsStore((s) => s.settings.autoHide);

    const actions = (
        <PageActions>
            {state?.windowsHidden && <Chip size="sm" variant="soft">Barra de Windows oculta</Chip>}
            <AddFileButton />
        </PageActions>
    );

    if (!available) {
        return (
            <div className="flex flex-col gap-5">
                {actions}
                <PinnedAppsGroups />
                <LookGroup />
                <p className="text-center text-[10px] text-pill-fg/30">Usarla como barra de tareas solo está disponible en la versión con Tauri</p>
            </div>
        );
    }

    const settings = state?.settings;
    const off = !settings?.enabled;
    const vertical = settings?.edge === "left" || settings?.edge === "right";
    const dodging = settings ? settings.dodge !== "off" : false;

    return (
        <div className="flex flex-col gap-5">
            {actions}

            <PinnedAppsGroups />

            <LookGroup />

            {!settings ? (
                <p className="py-6 text-center text-xs text-pill-fg/40">Cargando la barra de tareas…</p>
            ) : (
                <>
                    <SettingsGroup title="Usarla como barra de tareas">
                        <SettingsRow
                            label="Usar como barra de tareas"
                            hint="Saca la barra del dock a su propia ventana, en el monitor que elijas"
                            icon={LayoutPanelLeft}
                        >
                            <SettingsSwitch label="Usar la barra de apps como barra de tareas" isSelected={settings.enabled} onChange={(enabled) => void update({ enabled })} />
                        </SettingsRow>
                        <SettingsRow
                            label="En todos los monitores"
                            hint="Una barra en cada monitor; la principal va en el que elijas abajo"
                            icon={PanelsTopLeft}
                            isDisabled={off}
                        >
                            <SettingsSwitch
                                label="Una barra de tareas en cada monitor"
                                isSelected={settings.allMonitors}
                                isDisabled={off}
                                onChange={(allMonitors) => void update({ allMonitors })}
                            />
                        </SettingsRow>
                        <SettingsRow label="Borde" icon={PanelBottom} isDisabled={off}>
                            <Segmented<TaskbarEdge>
                                label="Borde de la pantalla"
                                value={settings.edge}
                                isDisabled={off}
                                onChange={(edge) => void update({ edge })}
                                options={[
                                    { value: "bottom", label: "Abajo" },
                                    { value: "top", label: "Arriba" },
                                    { value: "left", label: "Izquierda" },
                                    { value: "right", label: "Derecha" },
                                ]}
                            />
                        </SettingsRow>
                        <SettingsRow label="Alineación" hint="Dónde se agrupan los iconos a lo largo del borde" icon={AlignCenter} isDisabled={off}>
                            <Segmented<TaskbarAlign>
                                label="Alineación de los iconos"
                                value={settings.align}
                                isDisabled={off}
                                onChange={(align) => void update({ align })}
                                options={[
                                    { value: "start", label: vertical ? "Arriba" : "Izquierda" },
                                    { value: "center", label: "Centro" },
                                    { value: "end", label: vertical ? "Abajo" : "Derecha" },
                                ]}
                            />
                        </SettingsRow>
                    </SettingsGroup>

                    {settings.enabled && display && display.displays.length > 0 && (
                        <div className="flex flex-col gap-1.5">
                            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-pill-fg/50">{settings.allMonitors ? "Barra principal" : "Monitor"}</p>
                            <DisplayMap
                                displays={display.displays}
                                selectedId={settings.displayId ?? display.displays.find((d) => d.primary)?.id ?? null}
                                currentId={state.currentId}
                                marker={settings.edge}
                                subject={settings.allMonitors ? "Barra principal en" : "Barra de tareas en"}
                                onSelect={(displayId) => void update({ displayId })}
                            />
                        </div>
                    )}

                    <ItemsGroup isDisabled={off} vertical={vertical} />

                    <SettingsGroup title="Ventanas y barra de Windows">
                        <SettingsRow
                            label="Apartarse de las ventanas"
                            hint="Se esconde (queda la pestaña) mientras una ventana maximizada o que la pise esté en su monitor"
                            icon={ArrowDownToLine}
                            isDisabled={off || autoHide}
                        >
                            <Segmented<TaskbarDodge>
                                label="Cuándo se aparta la barra"
                                value={settings.dodge}
                                isDisabled={off || autoHide}
                                onChange={(dodge) => void update({ dodge })}
                                options={[
                                    { value: "off", label: "Nunca" },
                                    { value: "maximized", label: "Maximizadas" },
                                    { value: "overlap", label: "Si la tapan" },
                                ]}
                            />
                        </SettingsRow>
                        <SettingsRow
                            label="Ocultar la barra de Windows"
                            hint="La de ese monitor; vuelve al cerrar el dock. Pone la de Windows en ocultación automática"
                            icon={EyeOff}
                            isDisabled={off}
                        >
                            <SettingsSwitch
                                label="Ocultar la barra de tareas de Windows"
                                isSelected={settings.hideWindows}
                                isDisabled={off}
                                onChange={(hideWindows) => void update({ hideWindows })}
                            />
                        </SettingsRow>
                        <SettingsRow
                            label="Reservar espacio"
                            hint={
                                autoHide
                                    ? "No se reserva nada mientras la barra se oculta sola"
                                    : dodging
                                      ? "No se reserva nada mientras se aparta de las ventanas"
                                      : "Las ventanas maximizadas no se meten debajo de la barra"
                            }
                            icon={Maximize2}
                            isDisabled={off || autoHide || dodging}
                        >
                            <SettingsSwitch
                                label="Reservar espacio para la barra"
                                isSelected={settings.reserve}
                                isDisabled={off || autoHide || dodging}
                                onChange={(reserve) => void update({ reserve })}
                            />
                        </SettingsRow>
                    </SettingsGroup>

                    <SettingsGroup title="Atajos">
                        <SettingsRow label="Win+1 a Win+9" hint="Ahora están en Teclado, con los demás atajos" icon={Keyboard}>
                            <GoTo section="keyboard">Ir a Teclado</GoTo>
                        </SettingsRow>
                    </SettingsGroup>
                </>
            )}
        </div>
    );
}
