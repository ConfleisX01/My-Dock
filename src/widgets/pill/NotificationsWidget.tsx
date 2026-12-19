import { Bell, ChevronDown, ExternalLink, Layers, Moon, X } from "lucide-react";
import { NotificationsPeek } from "./peeks";
import { AnimatePresence } from "motion/react";
import { useMemo, useState } from "react";
import * as motion from "motion/react-client";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { AppFilter, type AppGroup } from "@/components/notification/AppFilter";
import { useAccent } from "@/components/notification/accent";
import { TimeAgo } from "@/components/TimeAgo";
import { fadeEdges, useScrollEdges } from "@/hooks/useScrollEdges";
import { DND_OPTIONS, dndUntilLabel, endDnd, startDnd } from "@/lib/dnd";
import { canOpenNotification, openNotificationApp, openNotificationLabel } from "@/lib/notifications";
import { useDndStore } from "@/stores/dnd.store";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useSettingsStore } from "@/stores/settings.store";
import { appKey, type DockNotification } from "@/types/notification";

// Medidas fijas de la lista. Cada tarjeta mide siempre lo mismo, diga lo que diga el aviso, y nada
// se encoge: con muchas apps la lista llega a su alto máximo y aparece el scroll, en vez de
// aplastar (y cortar) las tarjetas para que quepan.
const CARD_H = 72; // app y hora + título + una línea de mensaje
const HEADER_H = 24; // cabecera de un grupo
const EDGE_H = 6; // cada borde de la pila de un grupo plegado
const GAP = 6;
const VISIBLE_CARDS = 4;
const LIST_MAX_H = VISIBLE_CARDS * CARD_H + (VISIBLE_CARDS - 1) * GAP;

// Bordes que asoman bajo un grupo plegado (opacidad de cada uno, de delante hacia atrás)
const STACK_EDGES = [0.7, 0.4];

const enter = { opacity: 0, y: -8 };
const shown = { opacity: 1, y: 0 };
const leave = { opacity: 0, x: 24, transition: { duration: 0.15 } };

// Dentro de un grupo (o con una app elegida), la app ya está a la vista: el aviso no repite
// icono ni nombre
function NotificationItem({ notification, inGroup = false }: { notification: DockNotification; inGroup?: boolean }) {
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const icon = useNotificationMetaStore((s) => (notification.appId ? s.icons[notification.appId] : undefined));
    const accent = useAccent(notification, icon);
    const canOpen = canOpenNotification(notification);
    // El mensaje se corta a una línea para que la tarjeta no cambie de alto: el texto entero, al
    // dejar el puntero encima
    const tooltip = [notification.title, notification.message, canOpen && openNotificationLabel(notification)]
        .filter(Boolean)
        .join("\n");

    return (
        <motion.li
            layout
            initial={enter}
            animate={shown}
            exit={leave}
            onClick={() => canOpen && openNotificationApp(notification)}
            title={tooltip}
            className={`group relative flex shrink-0 items-center gap-2.5 overflow-hidden rounded-xl px-2.5 transition-colors ${
                canOpen ? "cursor-pointer hover:brightness-125" : ""
            }`}
            style={{
                height: CARD_H,
                background: `color-mix(in srgb, ${accent} 10%, color-mix(in srgb, var(--pill-fg) 4%, transparent))`,
            }}
        >
            {/* Franja con el color de la app */}
            <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-full" style={{ background: accent }} />

            {!inGroup && <AppAvatar icon={icon} source={notification.source} accent={accent} size={32} />}

            <div className="min-w-0 flex-1">
                <div className="flex h-4 items-center gap-2 text-[11px] leading-4">
                    {!inGroup && (
                        <span className="truncate font-semibold uppercase tracking-wide" style={{ color: accent }}>
                            {notification.source}
                        </span>
                    )}
                    <span className="shrink-0 tabular-nums text-pill-fg/40"><TimeAgo at={notification.receivedAt} /></span>
                    {(notification.count ?? 1) > 1 && (
                        <span className="rounded-full bg-pill-fg/15 px-1.5 text-pill-fg/80">×{notification.count}</span>
                    )}
                    {canOpen && <ExternalLink className="size-3 shrink-0 text-pill-fg/30 opacity-0 transition group-hover:opacity-100" />}
                </div>
                <p className="truncate text-sm font-medium leading-5">{notification.title}</p>
                {notification.message && <p className="truncate text-xs leading-4 text-pill-fg/60">{notification.message}</p>}
            </div>

            <div onClick={(e) => e.stopPropagation()}>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label="Descartar notificación"
                    onPress={() => dismiss(notification.id)}
                    className="size-6 min-w-0 rounded-full text-pill-fg/40 opacity-0 transition hover:bg-pill-fg/10 hover:text-pill-fg group-hover:opacity-100 data-[focus-visible=true]:opacity-100"
                >
                    <X className="size-3.5" />
                </Button>
            </div>
        </motion.li>
    );
}

/**
 * Avisos de una misma app. Plegado (por defecto) muestra solo el último, con bordes apilados
 * debajo que indican que hay más; la cabecera o esos bordes lo despliegan.
 */
function NotificationGroup({ items, open, onToggle }: {
    items: DockNotification[];
    open: boolean;
    onToggle: () => void;
}) {
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const latest = items[0];
    const icon = useNotificationMetaStore((s) => (latest.appId ? s.icons[latest.appId] : undefined));
    const accent = useAccent(latest, icon);
    const name = latest.source ?? "Sistema";
    const visible = open ? items : [latest];

    return (
        <motion.li layout initial={enter} animate={shown} exit={leave} className="group/app flex shrink-0 flex-col" style={{ gap: GAP / 2 }}>
            <div className="flex items-center gap-1.5 px-1" style={{ height: HEADER_H }}>
                <button
                    type="button"
                    onClick={onToggle}
                    aria-expanded={open}
                    aria-label={`${name}, ${items.length} notificaciones`}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg py-0.5 text-left text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-pill-accent/60"
                >
                    <AppAvatar icon={icon} source={latest.source} accent={accent} size={18} />
                    <span className="truncate font-semibold uppercase tracking-wide" style={{ color: accent }}>
                        {name}
                    </span>
                    <span
                        className="shrink-0 rounded-full px-1.5 tabular-nums text-pill-fg/80"
                        style={{ background: `color-mix(in srgb, ${accent} 20%, transparent)` }}
                    >
                        {items.length}
                    </span>
                    <span className="shrink-0 tabular-nums text-pill-fg/40"><TimeAgo at={latest.receivedAt} /></span>
                    <ChevronDown className={`size-3.5 shrink-0 text-pill-fg/40 transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label={`Descartar las ${items.length} notificaciones de ${name}`}
                    onPress={() => items.forEach((n) => dismiss(n.id))}
                    className="size-5 min-w-0 rounded-full text-pill-fg/40 opacity-0 transition hover:bg-pill-fg/10 hover:text-pill-fg group-hover/app:opacity-100 data-[focus-visible=true]:opacity-100"
                >
                    <X className="size-3" />
                </Button>
            </div>

            <ul className="flex flex-col" style={{ gap: GAP / 2 }}>
                <AnimatePresence initial={false}>
                    {visible.map((n) => (
                        <NotificationItem key={n.id} notification={n} inGroup />
                    ))}
                </AnimatePresence>
            </ul>

            {/* Plegado: el resto asoma por debajo del último, como una pila */}
            {!open && (
                <button
                    type="button"
                    tabIndex={-1} // la cabecera ya lo hace con el teclado
                    aria-hidden
                    onClick={onToggle}
                    className="flex cursor-pointer flex-col items-center"
                    style={{ marginTop: -GAP / 2 }}
                >
                    {STACK_EDGES.slice(0, Math.min(items.length - 1, STACK_EDGES.length)).map((opacity, i) => (
                        <span
                            key={i}
                            className="rounded-b-xl"
                            style={{
                                height: EDGE_H,
                                width: `calc(100% - ${(i + 1) * 16}px)`,
                                opacity,
                                background: `color-mix(in srgb, ${accent} 14%, color-mix(in srgb, var(--pill-fg) 6%, transparent))`,
                            }}
                        />
                    ))}
                </button>
            )}
        </motion.li>
    );
}

/** No molestar: aviso de que está activo, o la elección de duración al activarlo. */
function DndPanel({ choosing, onChosen }: { choosing: boolean; onChosen: () => void }) {
    const active = useDndStore((s) => s.active);
    const until = useDndStore((s) => s.until);
    const silenced = useDndStore((s) => s.suppressed.length);

    if (active) {
        return (
            <div className="flex items-center gap-2 rounded-xl bg-violet-500/15 px-2.5 py-2 text-xs">
                <Moon className="size-3.5 shrink-0 text-violet-400" />
                <div className="min-w-0 flex-1 leading-tight">
                    <p className="font-medium">No molestar</p>
                    <p className="truncate text-[10px] text-pill-fg/55">
                        {dndUntilLabel(until)}
                        {silenced > 0 && ` · ${silenced} sin avisar`}
                    </p>
                </div>
                <Button
                    variant="ghost"
                    size="sm"
                    onPress={() => endDnd()}
                    className="h-6 px-2 text-[11px] font-normal text-pill-fg/70 hover:bg-pill-fg/10 hover:text-pill-fg"
                >
                    Desactivar
                </Button>
            </div>
        );
    }

    if (!choosing) return null;

    return (
        <div className="flex flex-col gap-1.5 rounded-xl bg-pill-fg/5 p-2">
            <p className="px-0.5 text-[10px] text-pill-fg/50">Sin sonido ni avisos (se siguen guardando aquí) durante…</p>
            <div className="flex flex-wrap gap-1">
                {DND_OPTIONS.map(({ value, label }) => (
                    <Button
                        key={label}
                        variant="ghost"
                        size="sm"
                        onPress={() => {
                            startDnd(value);
                            onChosen();
                        }}
                        className="h-6 rounded-full bg-pill-fg/5 px-2.5 text-[11px] font-normal text-pill-fg/80 hover:bg-violet-500/20 hover:text-pill-fg"
                    >
                        {label}
                    </Button>
                ))}
            </div>
        </div>
    );
}

function NotificationsList() {
    const notifications = useNotificationStore((s) => s.notifications);
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const clear = useNotificationStore((s) => s.clearNotifications);
    const dndActive = useDndStore((s) => s.active);
    const [choosingDnd, setChoosingDnd] = useState(false);
    const groupByApp = useSettingsStore((s) => s.notifications.groupByApp);
    const setNotifications = useSettingsStore((s) => s.setNotifications);
    // Grupos desplegados y app elegida (por appKey); se olvidan al cerrar la píldora
    const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
    const [filter, setFilter] = useState<string | null>(null);
    const [listRef, edges] = useScrollEdges();

    // Por app, en el orden del aviso más reciente de cada una (la lista ya viene de nuevo a viejo)
    const groups = useMemo<AppGroup[]>(() => {
        const byApp = new Map<string, DockNotification[]>();
        for (const n of notifications) {
            const key = appKey(n);
            const list = byApp.get(key);
            if (list) list.push(n);
            else byApp.set(key, [n]);
        }
        return [...byApp.entries()];
    }, [notifications]);

    // La app elegida puede quedarse sin avisos (descartados aquí, en Windows o desde el teléfono):
    // entonces vuelve la lista completa
    const filtered = filter === null ? undefined : groups.find(([key]) => key === filter);
    const filteredName = filtered?.[1][0].source ?? "Sistema";

    const toggleGroup = (key: string) =>
        setOpenGroups((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });

    return (
        // Evita que los clics dentro de la lista cierren la píldora
        <div className="flex w-80 cursor-default flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1 px-1">
                <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
                    Notificaciones
                    {filtered && <span className="font-normal text-pill-fg/50"> · {filteredName}</span>}
                </h3>
                {!filtered && notifications.length > 1 && (
                    <Button
                        isIconOnly
                        variant="ghost"
                        size="sm"
                        aria-label="Agrupar por app"
                        aria-pressed={groupByApp}
                        onPress={() => setNotifications({ groupByApp: !groupByApp })}
                        className={`size-6 min-w-0 rounded-full hover:bg-pill-fg/10 ${
                            groupByApp ? "bg-pill-accent/15 text-pill-accent" : "text-pill-fg/50 hover:text-pill-fg"
                        }`}
                    >
                        <Layers className="size-3.5" />
                    </Button>
                )}
                {!dndActive && (
                    <Button
                        isIconOnly
                        variant="ghost"
                        size="sm"
                        aria-label="No molestar"
                        aria-expanded={choosingDnd}
                        onPress={() => setChoosingDnd((v) => !v)}
                        className={`size-6 min-w-0 rounded-full hover:bg-pill-fg/10 ${
                            choosingDnd ? "bg-violet-500/20 text-violet-400" : "text-pill-fg/50 hover:text-pill-fg"
                        }`}
                    >
                        <Moon className="size-3.5" />
                    </Button>
                )}
                {notifications.length > 0 && (
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={filtered ? `Borrar las notificaciones de ${filteredName}` : "Borrar todas las notificaciones"}
                        onPress={() => (filtered ? filtered[1].forEach((n) => dismiss(n.id)) : clear())}
                        className="h-6 px-2 text-xs font-normal text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        {filtered ? "Borrar" : "Borrar todo"}
                    </Button>
                )}
            </div>

            <DndPanel choosing={choosingDnd} onChosen={() => setChoosingDnd(false)} />

            {/* Con avisos de varias apps: una fila de iconos de cristal para quedarse con una */}
            {groups.length > 1 && <AppFilter groups={groups} selected={filtered ? filter : null} onSelect={setFilter} />}

            {notifications.length === 0 ? (
                <p className="py-6 text-center text-sm text-pill-fg/40">Sin notificaciones</p>
            ) : (
                <motion.ul
                    ref={listRef}
                    layoutScroll // las animaciones de layout de los avisos tienen en cuenta el scroll
                    className="flex flex-col overflow-y-auto overflow-x-hidden pr-1 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent]"
                    style={{ maxHeight: LIST_MAX_H, gap: GAP, ...fadeEdges(edges) }}
                >
                    <AnimatePresence initial={false}>
                        {filtered
                            ? filtered[1].map((n) => <NotificationItem key={n.id} notification={n} inGroup />)
                            : groupByApp
                              ? groups.map(([key, items]) =>
                                    // Una sola de esa app: sin cabecera, como en la lista sin agrupar
                                    items.length === 1 ? (
                                        <NotificationItem key={items[0].id} notification={items[0]} />
                                    ) : (
                                        <NotificationGroup
                                            key={`app:${key}`}
                                            items={items}
                                            open={openGroups.has(key)}
                                            onToggle={() => toggleGroup(key)}
                                        />
                                    )
                                )
                              : notifications.map((n) => <NotificationItem key={n.id} notification={n} />)}
                    </AnimatePresence>
                </motion.ul>
            )}
        </div>
    );
}

export function NotificationsWidget() {
    const count = useNotificationStore((s) => s.notifications.length);
    const dnd = useDndStore((s) => s.active);
    const Icon = dnd ? Moon : Bell;

    return (
        <PillContainer
            circular
            id="notifications"
            peek={<NotificationsPeek />}
            settingsSection="notifications"
            label={`Notificaciones${count > 0 ? `, ${count} sin leer` : ""}${dnd ? ", No molestar activado" : ""}`}
            compact={<Icon className="w-5" />}
            collapsed={
                <div className="relative">
                    <Icon className="w-5" />
                    {count > 0 && (
                        // Con No molestar el contador no llama la atención: se apaga
                        <span className={`absolute -right-1.5 -top-1.5 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-4 tabular-nums ${
                            dnd ? "bg-pill-fg/25 text-pill-fg" : "bg-pill-accent text-pill-on-accent"
                        }`}>
                            {count > 9 ? "9+" : count}
                        </span>
                    )}
                </div>
            }
            expanded={<NotificationsList />}
        />
    );
}
