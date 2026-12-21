import { create } from "zustand";
import { persist } from "zustand/middleware";
import { dockStorage } from "@/lib/storage";

/**
 * off: desactivado o sin proyecto · signed-out: falta entrar con tu usuario · connecting ·
 * connected: recibiendo en tiempo real · error: sin conexión (Supabase reintenta solo)
 */
export type CloudConnection = "off" | "signed-out" | "connecting" | "connected" | "error";

interface CloudState {
    enabled: boolean;
    projectUrl: string | null;
    anonKey: string | null;
    connection: CloudConnection; // no se guarda
    email: string | null; // no se guarda: sale de la sesión
    lastError: string | null; // no se guarda
    setEnabled: (enabled: boolean) => void;
    /** Proyecto nuevo (o ninguno): la sesión del anterior deja de valer */
    setProject: (projectUrl: string | null, anonKey: string | null) => void;
    setConnection: (connection: CloudConnection, lastError?: string | null) => void;
    setEmail: (email: string | null) => void;
}

export const useCloudStore = create<CloudState>()(
    persist(
        (set) => ({
            enabled: true,
            projectUrl: null,
            anonKey: null,
            connection: "off",
            email: null,
            lastError: null,
            setEnabled: (enabled) => set({ enabled }),
            setProject: (projectUrl, anonKey) => set({ projectUrl, anonKey }),
            setConnection: (connection, lastError = null) => set({ connection, lastError }),
            setEmail: (email) => set({ email }),
        }),
        {
            name: "my-dock:cloud",
            storage: dockStorage,
            partialize: ({ enabled, projectUrl, anonKey }) => ({ enabled, projectUrl, anonKey }),
        }
    )
);
