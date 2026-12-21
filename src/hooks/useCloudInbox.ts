import { useEffect } from "react";
import type { RealtimeChannel, Session } from "@supabase/supabase-js";
import { CLOUD_TABLE, getCloudClient, toNotification, type CloudMessage } from "@/lib/cloud";
import { useCloudStore } from "@/stores/cloud.store";
import { useNotificationStore } from "@/stores/notification.store";

const COLUMNS = "id,created_at,title,message,source,variant";
// Al arrancar o reconectar llegan los pendientes: solo se avisa de los recientes
const ANNOUNCE_WITHIN_MS = 12 * 60 * 60_000;
// Una consulta de vez en cuando: recoge lo que se escapara y evita que Supabase pause el proyecto
// gratuito por inactividad (lo hace tras una semana sin peticiones a la base de datos)
const CATCH_UP_EVERY_MS = 6 * 60 * 60_000;
const MAX_SEEN = 500;

/**
 * Recibe los avisos de la nube (Supabase, ver src/lib/cloud.ts) mientras haya proyecto, sesión y
 * esté activado: los pendientes al conectar y los nuevos en tiempo real. Cada uno se marca como
 * entregado en la tabla, así no se repite en el siguiente arranque.
 */
export function useCloudInbox() {
    const enabled = useCloudStore((s) => s.enabled);
    const projectUrl = useCloudStore((s) => s.projectUrl);
    const anonKey = useCloudStore((s) => s.anonKey);

    useEffect(() => {
        const { setConnection, setEmail } = useCloudStore.getState();
        if (!enabled || !projectUrl || !anonKey) {
            setConnection("off");
            return;
        }

        const client = getCloudClient(projectUrl, anonKey);
        const seen = new Set<string>();
        let channel: RealtimeChannel | null = null;
        let userId: string | null = null;
        let timer: ReturnType<typeof setInterval> | undefined;
        let stopped = false;

        const deliver = async (rows: CloudMessage[]) => {
            const fresh = rows.filter((r) => !seen.has(r.id));
            if (fresh.length === 0) return;
            const notifications = useNotificationStore.getState();
            for (const row of fresh) {
                seen.add(row.id);
                const announce = Date.now() - Date.parse(row.created_at) < ANNOUNCE_WITHIN_MS;
                const notification = toNotification(row, announce);
                notifications.recordApp(notification); // para que aparezca en las reglas por app
                // La isla, el sonido, la tarjeta del banco y No molestar los pone useIncomingNotifications
                notifications.addNotification(notification);
            }
            if (seen.size > MAX_SEEN) [...seen].slice(0, seen.size - MAX_SEEN).forEach((id) => seen.delete(id));

            const { error } = await client
                .from(CLOUD_TABLE)
                .update({ delivered_at: new Date().toISOString() })
                .in("id", fresh.map((r) => r.id));
            if (error) console.warn("[nube] no se pudieron marcar como entregados:", error.message);
        };

        const catchUp = async () => {
            const { data, error } = await client
                .from(CLOUD_TABLE)
                .select(COLUMNS)
                .is("delivered_at", null)
                .order("created_at", { ascending: true })
                .limit(100);
            if (stopped) return;
            if (error) {
                setConnection("error", error.message);
                return;
            }
            await deliver((data ?? []) as CloudMessage[]);
        };

        const stop = () => {
            clearInterval(timer);
            timer = undefined;
            if (channel) void client.removeChannel(channel);
            channel = null;
            userId = null;
        };

        const start = (session: Session) => {
            if (userId === session.user.id && channel) return;
            stop();
            userId = session.user.id;
            setEmail(session.user.email ?? null);
            setConnection("connecting");

            channel = client
                .channel(`dock-messages-${userId}`)
                .on(
                    "postgres_changes",
                    { event: "INSERT", schema: "public", table: CLOUD_TABLE, filter: `owner=eq.${userId}` },
                    (payload) => void deliver([payload.new as CloudMessage])
                )
                .subscribe((status, err) => {
                    if (stopped) return;
                    if (status === "SUBSCRIBED") {
                        setConnection("connected");
                        void catchUp(); // lo que llegó mientras no había conexión
                    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                        setConnection("error", err?.message ?? null);
                    }
                });
            timer = setInterval(() => void catchUp(), CATCH_UP_EVERY_MS);
        };

        const onSession = (session: Session | null) => {
            if (stopped) return;
            if (session) start(session);
            else {
                stop();
                setEmail(null);
                setConnection("signed-out");
            }
        };

        void client.auth.getSession().then(({ data }) => onSession(data.session));
        // supabase-js pide no llamar a otros métodos del cliente dentro de este callback
        const { data } = client.auth.onAuthStateChange((_event, session) => {
            setTimeout(() => onSession(session), 0);
        });

        // Al volver la red no hay que esperar al siguiente reintento
        const onOnline = () => {
            if (useCloudStore.getState().connection === "error") void catchUp();
        };
        window.addEventListener("online", onOnline);

        return () => {
            stopped = true;
            stop();
            data.subscription.unsubscribe();
            window.removeEventListener("online", onOnline);
            setConnection("off");
        };
    }, [enabled, projectUrl, anonKey]);
}
