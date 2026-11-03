"use client";

import { Bell } from "lucide-react";
import type { MouseEvent } from "react";
import PillContainer from "../components/Pill";
import { useDockStore } from "@/features/dock/store/dock.store";
import { useSettingsStore } from "../store/settings.store";
import { TOAST_ID, useToastStore } from "../store/toast.store";
import { useWidgetsStore } from "../store/widgets.store";

function ToastContent() {
    const notification = useToastStore((s) => s.current)!;
    const dismiss = useDockStore((s) => s.dismissNotification);
    const open = useWidgetsStore((s) => s.open);
    const close = useWidgetsStore((s) => s.close);

    const action = (fn: () => void) => (e: MouseEvent) => {
        e.stopPropagation(); // evita el toggle de la píldora
        fn();
    };

    return (
        <div className="flex w-72 flex-col gap-2">
            <div className="flex items-center gap-2 text-[11px] text-white/50">
                <Bell className="size-3.5" />
                <span className="truncate font-medium uppercase tracking-wide">
                    {notification.source ?? "Notificación"}
                </span>
                <span>· ahora</span>
                {(notification.count ?? 1) > 1 && (
                    <span className="rounded-full bg-white/15 px-1.5 text-white/80">×{notification.count}</span>
                )}
            </div>

            <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{notification.title}</p>
                {notification.message && (
                    <p className="line-clamp-2 text-xs text-white/60">{notification.message}</p>
                )}
            </div>

            <div className="flex justify-end gap-1">
                <button
                    type="button"
                    onClick={action(() => {
                        dismiss(notification.id);
                        close(TOAST_ID);
                    })}
                    className="rounded-full px-2 py-0.5 text-xs text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                >
                    Descartar
                </button>
                <button
                    type="button"
                    onClick={action(() => open("notifications"))}
                    className="rounded-full bg-white/10 px-2 py-0.5 text-xs transition-colors hover:bg-white/20"
                >
                    Ver todas
                </button>
            </div>
        </div>
    );
}

// Píldora momentánea: solo existe mientras hay un aviso abierto
export function NotificationToastWidget() {
    const hasToast = useToastStore((s) => s.current !== null);
    const seq = useToastStore((s) => s.seq);
    const active = useWidgetsStore((s) => s.activeId === TOAST_ID);
    const durationMs = useSettingsStore((s) => s.notifications.durationMs);

    if (!hasToast || !active) return null;

    return (
        <PillContainer
            key={seq} // reinicia el temporizador con cada aviso nuevo
            id={TOAST_ID}
            autoCloseMs={durationMs}
            collapsed={null}
            expanded={<ToastContent />}
        />
    );
}
