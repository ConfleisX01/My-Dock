import { useEffect } from "react";
import { formatWhen, REMINDER_SOURCE } from "@/lib/reminders";
import { useNotificationStore } from "@/stores/notification.store";
import { useRemindersStore, type Reminder } from "@/stores/reminders.store";

// Tras suspender el equipo un temporizador largo puede llegar tarde: se mira al menos cada minuto
const MAX_WAIT_MS = 60_000;
// Más tarde que esto (el dock estaba cerrado o el equipo suspendido): se dice que va con retraso
const LATE_MS = 2 * 60_000;

function announce(reminder: Reminder, now: number) {
    const late = now - reminder.at > LATE_MS;
    const notification = {
        id: `reminder-${reminder.id}-${reminder.at}`,
        variant: "info" as const,
        title: reminder.text,
        source: REMINDER_SOURCE,
        message: late ? `Era para ${formatWhen(reminder.at, new Date(now))} (con retraso)` : "Recordatorio",
        receivedAt: now,
        origin: "local" as const,
    };
    const notifications = useNotificationStore.getState();
    notifications.recordApp(notification); // para que aparezca en las reglas por app
    // La isla, el sonido y la prioridad los pone useIncomingNotifications, como a cualquier aviso
    notifications.addNotification(notification);
}

/** Avisa de cada recordatorio a su hora (también de los que vencieron con el dock cerrado). */
export function useReminders() {
    const reminders = useRemindersStore((s) => s.reminders);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;

        const check = () => {
            const now = Date.now();
            const pending = useRemindersStore.getState().reminders.filter((r) => !r.done);
            for (const reminder of pending.filter((r) => r.at <= now)) {
                announce(reminder, now);
                useRemindersStore.getState().fired(reminder.id, now);
            }
            const next = Math.min(...useRemindersStore.getState().reminders.filter((r) => !r.done).map((r) => r.at));
            if (Number.isFinite(next)) timer = setTimeout(check, Math.min(Math.max(next - Date.now(), 0), MAX_WAIT_MS));
        };

        check();
        return () => clearTimeout(timer);
    }, [reminders]);
}
