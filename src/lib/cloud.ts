// Nube (Supabase): avisos que llegan por internet, aunque el teléfono no esté en la red de la PC.
// El teléfono los envía a la Edge Function `dock-send` (supabase/functions/dock-send) y quedan en la
// tabla `dock_messages` (supabase/migrations). El dock entra con tu usuario y los recibe en tiempo
// real (useCloudInbox). La sesión se guarda en el store del dock, como los demás ajustes.

import { createClient, type SupportedStorage, type SupabaseClient } from "@supabase/supabase-js";
import type { DockNotification, NotificationVariant } from "@/types/notification";

export const CLOUD_SOURCE = "Nube";
export const CLOUD_TABLE = "dock_messages";
export const SEND_FUNCTION = "dock-send";
// Clave del store del dock (^my-dock:[\w:-]{1,64}$); supabase-js añade sufijos como -code-verifier
const AUTH_STORAGE_KEY = "my-dock:supabase-auth";

const VARIANTS: NotificationVariant[] = ["default", "success", "info", "warning", "danger"];

/** Fila de public.dock_messages (solo lo que lee el dock) */
export interface CloudMessage {
    id: string;
    created_at: string;
    title: string;
    message: string;
    source: string;
    variant: string;
}

/** https://<proyecto>.supabase.co sin barra final; null si no es una URL https */
export function normalizeProjectUrl(input: string): string | null {
    try {
        const url = new URL(input.trim());
        if (url.protocol !== "https:" || url.username || url.password) return null;
        return url.origin;
    } catch {
        return null;
    }
}

/** La anon key es un JWT (eyJ…) o la nueva publishable key (sb_publishable_…) */
export const isValidAnonKey = (key: string) => /^(eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_publishable_[\w-]{10,})$/.test(key.trim());

export const sendFunctionUrl = (projectUrl: string) => `${projectUrl}/functions/v1/${SEND_FUNCTION}`;

// La sesión va al store del dock (dock-store.json) en Tauri; en un navegador, a localStorage
const authStorage: SupportedStorage = window.dockApi?.storage
    ? {
          getItem: (key) => window.dockApi!.storage.getItem(key),
          setItem: (key, value) => window.dockApi!.storage.setItem(key, value),
          removeItem: (key) => window.dockApi!.storage.removeItem(key),
      }
    : {
          getItem: (key) => {
              try {
                  return localStorage.getItem(key);
              } catch {
                  return null;
              }
          },
          setItem: (key, value) => {
              try {
                  localStorage.setItem(key, value);
              } catch {
                  // sin acceso a localStorage
              }
          },
          removeItem: (key) => {
              try {
                  localStorage.removeItem(key);
              } catch {
                  // sin acceso a localStorage
              }
          },
      };

let cached: { id: string; client: SupabaseClient } | null = null;

/** Un solo cliente por proyecto (varios a la vez se pelearían por la misma sesión guardada) */
export function getCloudClient(projectUrl: string, anonKey: string): SupabaseClient {
    const id = `${projectUrl}|${anonKey}`;
    if (cached?.id === id) return cached.client;
    if (cached) void cached.client.removeAllChannels();
    const client = createClient(projectUrl, anonKey, {
        auth: { storage: authStorage, storageKey: AUTH_STORAGE_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    cached = { id, client };
    return client;
}

/** Un aviso de prueba como tu usuario (sin la Edge Function): prueba la tabla y el tiempo real */
export async function sendCloudTest(client: SupabaseClient): Promise<string | null> {
    const { error } = await client.from(CLOUD_TABLE).insert({
        title: "Prueba de la nube",
        message: "Si ves esto, el dock recibe avisos por internet",
        source: CLOUD_SOURCE,
        variant: "success",
    });
    return error?.message ?? null;
}

/** El aviso como lo muestra el dock. `announce`: si es reciente, cuenta como llegada nueva */
export function toNotification(row: CloudMessage, announce: boolean): DockNotification {
    const createdAt = Date.parse(row.created_at);
    const variant = VARIANTS.find((v) => v === row.variant) ?? "default";
    return {
        id: `cloud-${row.id}`,
        variant,
        title: row.title || "Nueva notificación",
        source: row.source || CLOUD_SOURCE,
        message: row.message,
        // Lo viejo (el dock estuvo apagado mucho tiempo) entra al historial con su hora, sin avisar
        receivedAt: announce || Number.isNaN(createdAt) ? Date.now() : createdAt,
        origin: "network",
    };
}
