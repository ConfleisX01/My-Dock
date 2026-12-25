import { useEffect } from "react";
import { getCloudClient, watchSession } from "@/lib/cloud";
import { CloudSync } from "@/lib/cloud-sync";
import { useCloudStore } from "@/stores/cloud.store";

let active: CloudSync | null = null;

/** "Sincronizar ahora" (Configuración › Nube y cuenta). false si no hay sesión */
export function syncNow(): boolean {
    if (!active) return false;
    void active.syncAll();
    return true;
}

/**
 * Sincroniza notas, tareas, recordatorios y apps por probar con Supabase mientras la nube esté
 * activada, la sincronización también y haya sesión (ver src/lib/cloud-sync.ts). Solo en la
 * ventana del dock, que es la que guarda: la barra de tareas recibe los cambios por useStoreSync.
 */
export function useCloudSync() {
    const enabled = useCloudStore((s) => s.enabled && s.syncEnabled);
    const projectUrl = useCloudStore((s) => s.projectUrl);
    const anonKey = useCloudStore((s) => s.anonKey);

    useEffect(() => {
        const { setSync } = useCloudStore.getState();
        if (!enabled || !projectUrl || !anonKey) {
            setSync("off");
            return;
        }

        const client = getCloudClient(projectUrl, anonKey);
        let sync: CloudSync | null = null;

        const stop = () => {
            sync?.stop();
            if (active === sync) active = null;
            sync = null;
        };

        const unwatch = watchSession(client, (session) => {
            if (!session) {
                stop();
                setSync("off");
                return;
            }
            if (sync?.userId === session.user.id) return; // solo se renovó el token
            stop();
            sync = new CloudSync(client, session.user.id, projectUrl, {
                onState: (state, error) => useCloudStore.getState().setSync(state, error ?? null),
            });
            active = sync;
            void sync.start();
        });

        // Al volver la red se sincroniza sin esperar al tiempo real
        const onOnline = () => void sync?.syncAll();
        window.addEventListener("online", onOnline);

        return () => {
            unwatch();
            window.removeEventListener("online", onOnline);
            stop();
            setSync("off");
        };
    }, [enabled, projectUrl, anonKey]);
}
