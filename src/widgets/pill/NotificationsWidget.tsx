import { Bell, ExternalLink, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { Button } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { AppAvatar } from "@/components/notification/AppAvatar";
import { formatAgo, useAccent } from "@/components/notification/accent";
import { openNotificationApp } from "@/lib/notifications";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore } from "@/stores/notification.store";
import type { DockNotification } from "@/types/notification";

function NotificationItem({ notification }: { notification: DockNotification }) {
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const icon = useNotificationMetaStore((s) => (notification.appId ? s.icons[notification.appId] : undefined));
    const accent = useAccent(notification, icon);
    const canOpen = !!notification.appId;

    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
            onClick={() => canOpen && openNotificationApp(notification)}
            title={canOpen ? `Abrir ${notification.source ?? "app"}` : undefined}
            className={`group relative flex items-start gap-2.5 overflow-hidden rounded-xl p-2.5 transition-colors ${
                canOpen ? "cursor-pointer hover:brightness-125" : ""
            }`}
            style={{ background: `color-mix(in srgb, ${accent} 10%, rgb(255 255 255 / 0.04))` }}
        >
            {/* Franja con el color de la app */}
            <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-full" style={{ background: accent }} />

            <AppAvatar icon={icon} source={notification.source} accent={accent} size={32} />

            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px]">
                    <span className="truncate font-semibold uppercase tracking-wide" style={{ color: accent }}>
                        {notification.source}
                    </span>
                    <span className="shrink-0 tabular-nums text-white/40">{formatAgo(notification.receivedAt)}</span>
                    {(notification.count ?? 1) > 1 && (
                        <span className="rounded-full bg-white/15 px-1.5 text-white/80">×{notification.count}</span>
                    )}
                    {canOpen && <ExternalLink className="size-3 shrink-0 text-white/30 opacity-0 transition group-hover:opacity-100" />}
                </div>
                <p className="truncate text-sm font-medium">{notification.title}</p>
                {notification.message && <p className="line-clamp-2 text-xs text-white/60">{notification.message}</p>}
            </div>

            <div onClick={(e) => e.stopPropagation()}>
                <Button
                    isIconOnly
                    variant="ghost"
                    size="sm"
                    aria-label="Descartar notificación"
                    onPress={() => dismiss(notification.id)}
                    className="size-6 min-w-0 rounded-full text-white/40 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100 data-[focus-visible=true]:opacity-100"
                >
                    <X className="size-3.5" />
                </Button>
            </div>
        </motion.li>
    );
}

function NotificationsList() {
    const notifications = useNotificationStore((s) => s.notifications);
    const clear = useNotificationStore((s) => s.clearNotifications);

    return (
        // Evita que los clics dentro de la lista cierren la píldora
        <div className="flex w-80 cursor-default flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-semibold">Notificaciones</h3>
                {notifications.length > 0 && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onPress={clear}
                        className="h-6 px-2 text-xs font-normal text-white/60 hover:bg-white/10 hover:text-white"
                    >
                        Borrar todo
                    </Button>
                )}
            </div>

            {notifications.length === 0 ? (
                <p className="py-6 text-center text-sm text-white/40">Sin notificaciones</p>
            ) : (
                <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.2)_transparent]">
                    <AnimatePresence initial={false}>
                        {notifications.map((n) => (
                            <NotificationItem key={n.id} notification={n} />
                        ))}
                    </AnimatePresence>
                </ul>
            )}
        </div>
    );
}

export function NotificationsWidget() {
    const count = useNotificationStore((s) => s.notifications.length);

    return (
        <PillContainer
            circular
            id="notifications"
            compact={<Bell className="w-5" />}
            collapsed={
                <div className="relative">
                    <Bell className="w-5" />
                    {count > 0 && (
                        <span className="absolute -right-1.5 -top-1.5 flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-4 tabular-nums">
                            {count > 9 ? "9+" : count}
                        </span>
                    )}
                </div>
            }
            expanded={<NotificationsList />}
        />
    );
}
