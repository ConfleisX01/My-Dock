import { Button } from "@/components/ui/button";
import type { DockNotification } from "../types";
import { NotificationCard } from "./NotificationCard";
import { Trash } from "lucide-react";

interface NotificationListProps {
    notifications: DockNotification[];
    onDismiss?: (id: string) => void;
    onOpen?: (id: string) => void;
    onClearNotifications?: () => void;
}

const MAX_VISIBLE: number = 1;

export function NotificationList({ notifications, onDismiss, onOpen, onClearNotifications }: NotificationListProps) {
    const visibleNotifications = notifications.slice(0, MAX_VISIBLE);
    const hiddenCount = Math.max(0, notifications.length - MAX_VISIBLE);

    if (notifications.length === 0) {
        return (
            <p className="py-6 text-center text-white shimmer text-sm text-muted-foreground">
                No tienes notificaciones
            </p>
        );
    }

    return (
        <section className="flex flex-col gap-2">
            {visibleNotifications.map((notification) => (
                <NotificationCard
                    key={notification.id}
                    notification={notification}
                    onDismiss={onDismiss}
                    onOpen={onOpen}
                />
            ))}

            {hiddenCount > 0 && (
                <div className="flex items-center justify-between px-2 pt-1">
                    <span className="text-xs text-white/50">
                        +{hiddenCount} notificaciones más
                    </span>
                    {
                        notifications.length > 0 ?
                        <Button size={"icon-sm"} title="Borrar" onClick={onClearNotifications}><Trash /></Button>
                        : null
                    }
                </div>
            )}
        </section>
    );
}