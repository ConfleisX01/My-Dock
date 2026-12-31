import { Blend, LayoutPanelTop, Monitor, Package, PanelTopClose, Wallet } from "lucide-react";
import { DEFAULT_DESKTOP_WIDGETS, useSettingsStore, type DesktopCorner } from "@/stores/settings.store";
import { GoTo, PageActions, ResetButton, Segmented, SettingsGroup, SettingsRow, SettingsSlider, SettingsSwitch } from "./SettingsControls";

/** Configuración › Widgets del escritorio: los cuadros de paquetes y finanzas en el monitor principal */
export function DesktopWidgetsSection() {
    const widgets = useSettingsStore((s) => s.desktopWidgets);
    const set = useSettingsStore((s) => s.setDesktopWidgets);
    const available = Boolean(window.dockApi?.desktopWidgets);
    const off = !widgets.enabled;

    return (
        <div className="flex flex-col gap-4 pb-1">
            <PageActions>
                {/* Conserva si están encendidos */}
                <ResetButton onPress={() => set({ ...DEFAULT_DESKTOP_WIDGETS, enabled: widgets.enabled })} />
            </PageActions>

            <p className="px-1 text-xs leading-relaxed text-pill-fg/60">
                Dos cuadros arriba, en una esquina de tu monitor principal: tus paquetes y tus finanzas. Son parte del escritorio: se esconden
                mientras una ventana los tapa y vuelven al apartarla (también con Win+D); con un clic en uno sale su detalle. Las tarjetas del
                centro y los avisos siguen saliendo igual: los widgets solo los complementan.
            </p>
            {!available && <p className="px-1 text-xs text-amber-500">Solo en la app de escritorio: aquí se guardan los ajustes, pero no hay escritorio donde ponerlos.</p>}

            <SettingsGroup title="En el escritorio">
                <SettingsRow label="Mostrar los widgets" hint="En el monitor principal; se esconden si una ventana los tapa" icon={Monitor}>
                    <SettingsSwitch label="Mostrar los widgets del escritorio" isSelected={widgets.enabled} onChange={(enabled) => set({ enabled })} />
                </SettingsRow>
                <SettingsRow label="Esquina" hint="Arriba, a un lado del área de trabajo" icon={LayoutPanelTop} isDisabled={off}>
                    <Segmented<DesktopCorner>
                        label="Esquina de los widgets"
                        value={widgets.corner}
                        isDisabled={off}
                        onChange={(corner) => set({ corner })}
                        options={[
                            { value: "left", label: "Izquierda" },
                            { value: "right", label: "Derecha" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow label="Cristal" hint="Más oscuro se lee mejor sobre cualquier fondo de pantalla" icon={Blend} isDisabled={off}>
                    <SettingsSlider
                        label="Lo oscuro del cristal"
                        value={Math.round(widgets.glass * 100)}
                        minValue={20}
                        maxValue={85}
                        step={5}
                        isDisabled={off}
                        format={(v) => `${v} %`}
                        onChange={(v) => set({ glass: v / 100 })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Qué se ve">
                <SettingsRow label="Paquetes" hint="Lo que va en camino, su seguimiento y la clave para recibirlo" icon={Package} isDisabled={off}>
                    <GoTo section="packages">Avisos</GoTo>
                    <SettingsSwitch label="Widget de paquetes" isDisabled={off} isSelected={widgets.packages} onChange={(packages) => set({ packages })} />
                </SettingsRow>
                <SettingsRow label="Finanzas" hint="Lo gastado del mes, los próximos cobros y tus presupuestos" icon={Wallet} isDisabled={off}>
                    <GoTo section="expenses">Gastos</GoTo>
                    <SettingsSwitch label="Widget de finanzas" isDisabled={off} isSelected={widgets.finances} onChange={(finances) => set({ finances })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Píldoras del dock">
                <SettingsRow label="Quitar sus píldoras del dock" hint="Paquetes y Gastos dejan su sitio en la barra de arriba mientras su widget está en el escritorio" icon={PanelTopClose} isDisabled={off}>
                    <SettingsSwitch label="Quitar las píldoras de Paquetes y Gastos" isDisabled={off} isSelected={widgets.replacePills} onChange={(replacePills) => set({ replacePills })} />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
