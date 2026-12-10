import { useEffect } from "react";

/** Lo mínimo de un store con `persist` de zustand */
interface PersistedStore {
    persist: {
        getOptions: () => { name?: string };
        rehydrate: () => Promise<void> | void;
    };
}

/**
 * Mantiene estos stores al día con lo que guarda la otra ventana (la barra de tareas refleja las
 * apps fijadas, el tema, las notificaciones... que cambian en el dock). `stores` debe ser estable.
 */
export function useStoreSync(stores: readonly PersistedStore[]) {
    useEffect(() => {
        const onChange = window.dockApi?.storage.onChange;
        if (!onChange) return;
        return onChange((key) => {
            for (const store of stores) {
                if (store.persist.getOptions().name === key) void store.persist.rehydrate();
            }
        });
    }, [stores]);
}
