import { Bell, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { PillContainer } from "@/components/PillContainer";
import { useNotificationStore } from "@/stores/notification.store";
import type { DockNotification } from "@/types/notification";

const timeFormat = new Intl.DateTimeFormat("es-MX", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

function formatTime(value: unknown) {
    if (!value) return "";
    const date = new Date(value as string | number | Date);
    return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date);
}

function NotificationItem({ notification }: { notification: DockNotification }) {
    const dismiss = useNotificationStore((s) => s.dismissNotification);
    const time = formatTime((notification as { timestamp?: unknown }).timestamp);

    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 24, transition: { duration: 0.15 } }}
            className="group flex items-start gap-2 rounded-xl bg-white/5 p-2.5"
        >
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] text-white/50">
                    <span className="truncate font-medium uppercase tracking-wide">
                        {notification.source}
                    </span>
                    {time && <span className="tabular-nums">{time}</span>}
                    {(notification.count ?? 1) > 1 && (
                        <span className="rounded-full bg-white/15 px-1.5 text-white/80">
                            ×{notification.count}
                        </span>
                    )}
                </div>
                <p className="truncate text-sm font-medium">{notification.title}</p>
                {notification.message && (
                    <p className="line-clamp-2 text-xs text-white/60">{notification.message}</p>
                )}
            </div>

            <button
                type="button"
                aria-label="Descartar notificación"
                onClick={() => dismiss(notification.id)}
                className="rounded-full p-1 text-white/40 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100 focus-visible:opacity-100"
            >
                <X className="size-3.5" />
            </button>
        </motion.li>
    );
}

function NotificationsList() {
    const notifications = useNotificationStore((s) => s.notifications);
    const clear = useNotificationStore((s) => s.clearNotifications);

    return (
        // Evita que los clics dentro de la lista cierren la píldora
        <div
            className="flex w-72 cursor-default flex-col gap-2"
            onClick={(e) => e.stopPropagation()}
        >
            <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-semibold">Notificaciones</h3>
                {notifications.length > 0 && (
                    <button
                        type="button"
                        onClick={clear}
                        className="rounded-full px-2 py-0.5 text-xs text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        Borrar todo
                    </button>
                )}
            </div>

            {notifications.length === 0 ? (
                <p className="py-6 text-center text-sm text-white/40">Sin notificaciones</p>
            ) : (
                <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.2)_transparent]">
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