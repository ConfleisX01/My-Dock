import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
    Activity, Armchair, ClipboardList, Eye, BatteryCharging, Mic, ShieldCheck, Bell, BellRing, CalendarDays, Coffee, Moon, Repeat, ChevronDown, ChevronUp, Clock, CloudSun, Component, Disc3, Headphones, Layers, Minimize2,
    Music, Rocket, Settings, Sparkles, Timer, Volume2,
} from "lucide-react";
import { Button, Chip } from "@heroui/react";
import { useSettingsStore, type ActivitySettings, type OthersEffect } from "@/stores/settings.store";
import { PILL_WIDGETS, type WidgetDefinition } from "@/widgets/registry";
import { SectionHeader } from "./SectionHeader";
import { Segmented, SettingsGroup, SettingsRow, SettingsSwitch } from "./SettingsControls";

type Zone = WidgetDefinition["zone"];

// Avisos breves del sistema en la isla central (ver ActivityIsland)
const ACTIVITY_ROWS: { key: keyof ActivitySettings; label: string; hint: string; icon: LucideIcon }[] = [
    { key: "song", label: "Canción nueva", hint: "Portada y título al cambiar de pista (no en No molestar)", icon: Disc3 },
    { key: "volume", label: "Volumen", hint: "Al cambiarlo con las teclas o desde Windows", icon: Volume2 },
    { key: "audioDevice", label: "Salida de audio", hint: "Al conectar auriculares o cambiar de altavoces", icon: Headphones },
    { key: "power", label: "Cargador y batería", hint: "Al conectar o quitar el cargador y con batería baja", icon: BatteryCharging },
    { key: "timer", label: "Temporizador en marcha", hint: "Tiempo restante fijo en la isla mientras corre", icon: Timer },
    { key: "privacy", label: "Micrófono y cámara", hint: "Cuando una app empieza a usarlos", icon: Mic },
];

const META: Record<string, { label: string; hint: string; icon: LucideIcon; locked?: boolean }> = {
    clock: { label: "Reloj", hint: "Hora actual", icon: Clock },
    calendar: { label: "Calendario", hint: "Fecha y eventos", icon: CalendarDays },
    weather: { label: "Clima", hint: "Temperatura y pronóstico", icon: CloudSun },
    player: { label: "Reproductor", hint: "Música en reproducción", icon: Music },
    launcher: { label: "Lanzador", hint: "Juegos y aplicaciones", icon: Rocket },
    productivity: { label: "Productividad", hint: "Tareas, notas y recordatorios", icon: Component },
    clipboard: { label: "Portapapeles", hint: "Historial de lo copiado", icon: ClipboardList },
    system: { label: "Monitor del sistema", hint: "CPU, memoria, GPU y red", icon: Activity },
    privacy: { label: "Privacidad", hint: "Solo aparece con el micrófono o la cámara en uso", icon: ShieldCheck },
    notifications: { label: "Notificaciones", hint: "Historial de avisos", icon: Bell },
    settings: { label: "Configuración", hint: "En la barra de apps; arriba solo si la ocultas", icon: Settings, locked: true },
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
                        className="flex size-7 items-center justify-center rounded-full border border-(--pill-border) pill-surface text-(--pill-fg)"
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
    const [animations, setAnimations] = useState(true);
    const activities = useSettingsStore((s) => s.activities);
    const timer = useSettingsStore((s) => s.timer);
    const setTimer = useSettingsStore((s) => s.setTimer);
    const setActivities = useSettingsStore((s) => s.setActivities);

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
                    <span className="flex items-center gap-2 text-[10px] text-pill-fg/30">
                        {zoneItems.length} píldoras
                        <Chip size="sm" variant="soft" color="accent">Próximamente</Chip>
                    </span>
                }
            >
                {zoneItems.length === 0 && <p className="px-3 py-4 text-center text-[11px] text-pill-fg/30">Sin píldoras</p>}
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
                <SettingsRow
                    label="Las demás, al abrir una"
                    hint="Pasa el puntero (o el foco) sobre una para verla normal"
                    icon={Layers}
                >
                    <Segmented<OthersEffect>
                        label="Efecto sobre las demás píldoras"
                        value={pills.othersEffect}
                        onChange={(othersEffect) => setPills({ othersEffect })}
                        options={[
                            { value: "recede", label: "Al fondo" },
                            { value: "dim", label: "Atenuar" },
                            { value: "none", label: "Sin cambios" },
                        ]}
                    />
                </SettingsRow>
                <SettingsRow label="Monitor del sistema" hint="Píldora con CPU, memoria, GPU y red (sin ella no se mide nada)" icon={Activity}>
                    <SettingsSwitch
                        label="Monitor del sistema"
                        isSelected={pills.systemMonitor}
                        onChange={(systemMonitor) => setPills({ systemMonitor })}
                    />
                </SettingsRow>
                <SettingsRow
                    label="Historial del portapapeles"
                    hint="Solo en memoria; nunca guarda lo que copian los gestores de contraseñas"
                    icon={ClipboardList}
                >
                    <SettingsSwitch
                        label="Historial del portapapeles"
                        isSelected={pills.clipboard}
                        onChange={(clipboard) => setPills({ clipboard })}
                    />
                </SettingsRow>
                <SettingsRow label="Vista previa al pasar el puntero" hint="Un resumen debajo de la píldora; clic para abrirla entera" icon={Eye}>
                    <SettingsSwitch
                        label="Vista previa al pasar el puntero"
                        isSelected={pills.hoverPreview}
                        onChange={(hoverPreview) => setPills({ hoverPreview })}
                    />
                </SettingsRow>
                <SettingsRow label="Modo compacto" hint="Las demás píldoras se reducen a su icono al abrir una" icon={Minimize2}>
                    <SettingsSwitch
                        label="Modo compacto"
                        isSelected={pills.compactOthers}
                        onChange={(compactOthers) => setPills({ compactOthers })}
                    />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Pomodoro">
                <SettingsRow label="Concentración" hint="Duración de cada sesión" icon={Timer}>
                    <Segmented<number>
                        label="Minutos de concentración"
                        value={timer.focusMin}
                        onChange={(focusMin) => setTimer({ focusMin })}
                        options={[15, 25, 30, 45, 50].map((m) => ({ value: m, label: `${m}` }))}
                    />
                </SettingsRow>
                <SettingsRow label="Descanso" hint="Corto, tras cada sesión" icon={Coffee}>
                    <Segmented<number>
                        label="Minutos de descanso"
                        value={timer.shortBreakMin}
                        onChange={(shortBreakMin) => setTimer({ shortBreakMin })}
                        options={[3, 5, 10].map((m) => ({ value: m, label: `${m}` }))}
                    />
                </SettingsRow>
                <SettingsRow label="Descanso largo" hint={`Cada ${timer.longEvery} sesiones`} icon={Armchair}>
                    <Segmented<number>
                        label="Minutos de descanso largo"
                        value={timer.longBreakMin}
                        onChange={(longBreakMin) => setTimer({ longBreakMin })}
                        options={[10, 15, 20, 30].map((m) => ({ value: m, label: `${m}` }))}
                    />
                    <Segmented<number>
                        label="Sesiones antes del descanso largo"
                        value={timer.longEvery}
                        onChange={(longEvery) => setTimer({ longEvery })}
                        options={[2, 3, 4, 5].map((n) => ({ value: n, label: `×${n}` }))}
                    />
                </SettingsRow>
                <SettingsRow label="Empezar sola la siguiente fase" hint="Si no, espera a que pulses reanudar" icon={Repeat}>
                    <SettingsSwitch label="Empezar sola la siguiente fase" isSelected={timer.autoStart} onChange={(autoStart) => setTimer({ autoStart })} />
                </SettingsRow>
                <SettingsRow label="No molestar al concentrarte" hint="Se quita al terminar (o al pausar) con el resumen" icon={Moon}>
                    <SettingsSwitch label="No molestar al concentrarte" isSelected={timer.dndDuringFocus} onChange={(dndDuringFocus) => setTimer({ dndDuringFocus })} />
                </SettingsRow>
                <SettingsRow label="Sonido al terminar" hint="El tono de las notificaciones" icon={BellRing}>
                    <SettingsSwitch label="Sonido al terminar" isSelected={timer.sound} onChange={(sound) => setTimer({ sound })} />
                </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Actividades en vivo">
                {ACTIVITY_ROWS.map(({ key, label, hint, icon }) => (
                    <SettingsRow key={key} label={label} hint={hint} icon={icon}>
                        <SettingsSwitch
                            label={label}
                            isSelected={activities[key]}
                            onChange={(value) => setActivities({ [key]: value })}
                        />
                    </SettingsRow>
                ))}
            </SettingsGroup>

            <SettingsGroup title="Próximamente" action={<Chip size="sm" variant="soft" color="accent">En diseño</Chip>}>
                <SettingsRow label="Animaciones" hint="Transiciones al expandir y contraer" icon={Sparkles}>
                    <SettingsSwitch label="Animaciones" isSelected={animations} onChange={setAnimations} />
                </SettingsRow>
            </SettingsGroup>
        </div>
    );
}
