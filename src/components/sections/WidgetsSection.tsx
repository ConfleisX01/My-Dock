import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
    Bell, CalendarDays, ChevronDown, ChevronUp, Clock, CloudSun, Component, Minimize2, Music, Rocket, Settings, Sparkles, Timer,
} from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useSettingsStore } from "@/stores/settings.store";
import { PILL_WIDGETS, type WidgetDefinition } from "@/widgets/registry";
import { SectionHeader } from "./SectionHeader";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

type Zone = WidgetDefinition["zone"];

const META: Record<string, { label: string; hint: string; icon: LucideIcon; locked?: boolean }> = {
    clock: { label: "Reloj", hint: "Hora actual", icon: Clock },
    calendar: { label: "Calendario", hint: "Fecha y eventos", icon: CalendarDays },
    weather: { label: "Clima", hint: "Temperatura y pronóstico", icon: CloudSun },
    player: { label: "Reproductor", hint: "Música en reproducción", icon: Music },
    launcher: { label: "Lanzador", hint: "Juegos y aplicaciones", icon: Rocket },
    productivity: { label: "Productividad", hint: "Tareas, notas y recordatorios", icon: Component },
    notifications: { label: "Notificaciones", hint: "Historial de avisos", icon: Bell },
    settings: { label: "Configuración", hint: "Siempre visible", icon: Settings, locked: true },
};

interface PillItem {
    id: string;
    zone: Zone;
    visible: boolean;
}

// Barra del dock en miniatura con la distribución elegida
function LayoutPreview({ items }: { items: PillItem[] }) {
    const zone = (z: Zone) =>
        items
            .filter((i) => i.zone === z && i.visible)
            .map((i) => {
                const Icon = META[i.id]?.icon ?? Component;
                return (
                    <span
                        key={i.id}
                        title={META[i.id]?.label}
                        className="flex size-7 items-center justify-center rounded-full border border-(--pill-border) bg-(--pill-bg) text-(--pill-fg)"
                    >
                        <Icon className="size-3.5" />
                    </span>
                );
            });

    return (
        <div className="flex items-center justify-between gap-4 rounded-xl bg-[linear-gradient(135deg,#1e293b,#0f172a)] px-3 py-2.5">
            <div className="flex min-h-7 items-center gap-1.5">{zone("left")}</div>
            <div className="flex min-h-7 items-center gap-1.5">{zone("right")}</div>
        </div>
    );
}

export function WidgetsSection() {
    const [items, setItems] = useState<PillItem[]>(() =>
        PILL_WIDGETS.map(({ id, zone }) => ({ id, zone, visible: true }))
    );
    // Cierre automático: ajuste real, lo usan todas las píldoras (ver PillContainer)
    const pills = useSettingsStore((s) => s.pills);
    const setPills = useSettingsStore((s) => s.setPills);
    const [compactOthers, setCompactOthers] = useState(true);
    const [animations, setAnimations] = useState(true);

    const update = (id: string, patch: Partial<PillItem>) =>
        setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));

    // Mueve la píldora una posición dentro de su zona
    const move = (id: string, dir: -1 | 1) =>
        setItems((list) => {
            const item = list.find((i) => i.id === id)!;
            const zone = list.filter((i) => i.zone === item.zone);
            const target = zone[zone.indexOf(item) + dir];
            if (!target) return list;
            const a = list.indexOf(item);
            const b = list.indexOf(target);
            const next = [...list];
            [next[a], next[b]] = [next[b], next[a]];
            return next;
        });

    const renderZone = (zone: Zone, title: string) => {
        const zoneItems = items.filter((i) => i.zone === zone);
        return (
            <SettingsGroup
                title={title}
                action={
                    <span className="flex items-center gap-2 text-[10px] text-white/30">
                        {zoneItems.length} píldoras
                        <Chip size="sm" variant="soft" color="accent">Próximamente</Chip>
                    </span>
                }
            >
                {zoneItems.length === 0 && <p className="px-3 py-4 text-center text-[11px] text-white/30">Sin píldoras</p>}
                {zoneItems.map((item, index) => {
                    const meta = META[item.id] ?? { label: item.id, hint: "", icon: Component };
                    return (
                        <SettingsRow key={item.id} label={meta.label} hint={meta.hint} icon={meta.icon} isDisabled={!item.visible}>
                            <div className="flex">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    isIconOnly
                                    aria-label={`Subir ${meta.label}`}
                                    isDisabled={index === 0}
                                    onPress={() => move(item.id, -1)}
                                    className="size-6 min-w-0"
                                >
                                    <ChevronUp className="size-3.5" />
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    isIconOnly
                                    aria-label={`Bajar ${meta.label}`}
                                    isDisabled={index === zoneItems.length - 1}
                                    onPress={() => move(item.id, 1)}
                                    className="size-6 min-w-0"
                                >
                                    <ChevronDown className="size-3.5" />
                                </Button>
                            </div>
                            <Segmented<Zone>
                                label={`Zona de ${meta.label}`}
                                value={item.zone}
                                onChange={(z) => update(item.id, { zone: z })}
                                options={[
                                    { value: "left", label: "Izq." },
                                    { value: "right", label: "Der." },
                                ]}
                            />
                            <SettingsSwitch
                                label={`Mostrar ${meta.label}`}
                                isSelected={item.visible}
                                isDisabled={meta.locked}
                                onChange={(visible) => update(item.id, { visible })}
                            />
                        </SettingsRow>
                    );
                })}
            </SettingsGroup>
        );
    };

    return (
        <div className="flex flex-col gap-4">
            <SectionHeader
                title="Widgets"
                description="Qué píldoras se muestran, en qué orden y cómo se comportan"
            />

            <LayoutPreview items={items} />

            {renderZone("left", "Izquierda")}
            {renderZone("right", "Derecha")}

            <SettingsGroup title="Comportamiento">
                <SettingsRow
                    label="Cerrar automáticamente"
                    hint="Tiempo desde que dejas de usarla: con el puntero encima o escribiendo no se cierra"
                    icon={Timer}
                >
                    <Segmented<number>
                        label="Segundos antes de cerrar"
                        value={pills.closeAfterMs}
                        isDisabled={!pills.autoClose}
                        onChange={(closeAfterMs) => setPills({ closeAfterMs })}
                        options={[3, 5, 8, 10, 15].map((s) => ({ value: s * 1000, label: `${s} s` }))}
                    />
                    <SettingsSwitch
                        label="Cerrar automáticamente"
                        isSelected={pills.autoClose}
                        onChange={(autoClose) => setPills({ autoClose })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Próximamente" action={<Chip size="sm" variant="soft" color="accent">En diseño</Chip>}>
                <SettingsRow label="Modo compacto" hint="Las demás píldoras se reducen a su icono al abrir una" icon={Minimize2}>
                    <SettingsSwitch label="Modo compacto" isSelected={compactOthers} onChange={setCompactOthers} />
                </SettingsRow>
                <SettingsRow label="Animaciones" hint="Transiciones al expandir y contraer" icon={Sparkles}>
                    <SettingsSwitch label="Animaciones" isSelected={animations} onChange={setAnimations} />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
