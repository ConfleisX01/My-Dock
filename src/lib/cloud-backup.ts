// Respaldo de ajustes en Supabase (tabla dock_settings, una fila por usuario): tema, reloj, barra de
// apps, calendarios, modo juego, No molestar… Se hace a mano desde Configuración › Nube y cuenta, para que
// restaurar nunca pise lo de esta PC sin querer. Las notas, tareas, recordatorios y apps por
// probar no van aquí: esos se sincronizan solos (cloud-sync.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { rawStorage } from "@/lib/cloud";
import { useAppsStore } from "@/stores/apps.store";
import { useCalendarStore } from "@/stores/calendar.store";
import { useClockStore } from "@/stores/clock.store";
import { useDndStore } from "@/stores/dnd.store";
import { useGameModeStore } from "@/stores/game-mode.store";
import { usePaletteStore } from "@/stores/palette.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";

const STORES = [useSettingsStore, useThemeStore, useClockStore, useDndStore, useGameModeStore, usePaletteStore, useAppsStore, useCalendarStore];

const nameOf = (store: (typeof STORES)[number]) => store.persist.getOptions().name ?? "";

/** Sube los ajustes de esta PC. Devuelve el error o null */
export async function backupSettings(client: SupabaseClient): Promise<string | null> {
    const data: Record<string, unknown> = {};
    for (const store of STORES) {
        const raw = rawStorage.getItem(nameOf(store));
        if (!raw) continue;
        try {
            data[nameOf(store)] = JSON.parse(raw);
        } catch {
            // un valor dañado no se respalda
        }
    }
    const { error } = await client.from("dock_settings").upsert({ data }, { onConflict: "owner" });
    return error ? error.message : null;
}

/** Cuándo se hizo el último respaldo (null si no hay) */
export async function lastBackupAt(client: SupabaseClient): Promise<number | null> {
    const { data } = await client.from("dock_settings").select("updated_at").maybeSingle();
    return data?.updated_at ? Date.parse(data.updated_at) : null;
}

/** Reemplaza los ajustes de esta PC con el respaldo. Devuelve el error o null */
export async function restoreSettings(client: SupabaseClient): Promise<string | null> {
    const { data, error } = await client.from("dock_settings").select("data").maybeSingle();
    if (error) return error.message;
    const saved = data?.data as Record<string, unknown> | undefined;
    if (!saved || typeof saved !== "object") return "Todavía no hay un respaldo";

    for (const store of STORES) {
        const value = saved[nameOf(store)];
        if (value === undefined || value === null || typeof value !== "object") continue;
        rawStorage.setItem(nameOf(store), JSON.stringify(value));
        await store.persist.rehydrate();
    }
    return null;
}
