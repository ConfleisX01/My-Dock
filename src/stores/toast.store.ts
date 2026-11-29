import { create } from "zustand";
import type { DockNotification } from "@/types/notification";

export const TOAST_ID = "notification-toast";

// Avisos que esperan detrás del visible (los más antiguos se descartan de la cola, no del historial)
const MAX_QUEUE = 3;

interface QueuedToast {
    notification: DockNotification;
    sticky: boolean;
}

interface ToastState {
    current: DockNotification | null;
    sticky: boolean; // prioridad: no se cierra sola
    seq: number; // cambia con cada aviso, aunque sea la misma notificación repetida
    // Avisos que estaban a la vista cuando llegó otro: vuelven al cerrar el de arriba
    queue: QueuedToast[];
    fromQueue: boolean; // el visible salió de la cola (ya se vio un momento: dura menos)
    show: (notification: DockNotification, options?: { sticky?: boolean }) => void;
    /**
     * Pasa al siguiente de la cola. `lookup` da la versión actual de cada aviso en el historial
     * (pudo descartarse o agruparse con repeticiones mientras esperaba). false si no queda ninguno.
     */
    next: (lookup: (id: string) => DockNotification | undefined) => boolean;
    hide: () => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
    current: null,
    sticky: false,
    seq: 0,
    queue: [],
    fromQueue: false,

    show: (notification, options) =>
        set((s) => {
            // Una repetición del mismo aviso no se apila consigo misma
            let queue = s.queue.filter((q) => q.notification.id !== notification.id);
            if (s.current && s.current.id !== notification.id) {
                queue = [{ notification: s.current, sticky: s.sticky }, ...queue].slice(0, MAX_QUEUE);
            }
            return { current: notification, sticky: options?.sticky ?? false, seq: s.seq + 1, queue, fromQueue: false };
        }),

    next: (lookup) => {
        const queue = [...get().queue];
        while (queue.length > 0) {
            const { notification, sticky } = queue.shift()!;
            const fresh = lookup(notification.id);
            if (!fresh) continue; // ya no está en el historial
            set((s) => ({ current: fresh, sticky, seq: s.seq + 1, queue, fromQueue: true }));
            return true;
        }
        set({ queue: [] });
        return false;
    },

    hide: () => set({ current: null, sticky: false, queue: [], fromQueue: false }),
}));
