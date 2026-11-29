import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

/**
 * No molestar. Se guarda (sobrevive a reiniciar el dock) junto con los avisos que se callaron,
 * para el resumen al terminar. Las acciones (activar, terminar, resumen) están en lib/dnd.ts.
 */
interface DndState {
    active: boolean;
    until: number | null; // ms; null = hasta que lo desactives
    suppressed: string[]; // ids de los avisos que llegaron sin anunciarse
}

export const useDndStore = create<DndState>()(
    persist(
        (): DndState => ({ active: false, until: null, suppressed: [] }),
        { name: "my-dock:dnd", storage: dockStorage }
    )
);

/** Activo ahora (y no caducado: el temporizador pudo no dispararse con el equipo suspendido). */
export const isDndActive = (state: DndState = useDndStore.getState(), now = Date.now()) =>
    state.active && (state.until === null || state.until > now);
