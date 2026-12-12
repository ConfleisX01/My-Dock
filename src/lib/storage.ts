import { createJSONStorage, type StateStorage } from "zustand/middleware";

/**
 * Almacenamiento de los stores persistidos.
 *
 * En la app de escritorio los datos viven en el proceso principal (dock-store.json), así que
 * desarrollo y versión compilada comparten ajustes. En un navegador normal se usa localStorage.
 */

const safeLocal = {
    get: (key: string) => {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    remove: (key: string) => {
        try {
            localStorage.removeItem(key);
        } catch {
            // sin acceso a localStorage
        }
    },
};

const mainProcessStorage = (api: NonNullable<NonNullable<Window["dockApi"]>["storage"]>): StateStorage => ({
    getItem: (key) => {
        const value = api.getItem(key);
        if (value !== null) return value;

        // Migración: los ajustes de antes estaban en el localStorage de este origen
        const legacy = safeLocal.get(key);
        if (legacy !== null) {
            api.setItem(key, legacy);
            safeLocal.remove(key);
        }
        return legacy;
    },
    setItem: (key, value) => api.setItem(key, value),
    removeItem: (key) => api.removeItem(key),
});

const storage = window.dockApi?.storage;

export const dockStorage = createJSONStorage(() => (storage ? mainProcessStorage(storage) : localStorage));
