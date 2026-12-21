// Sincronización con Supabase de notas, tareas, recordatorios y apps por probar
// (tablas en supabase/migrations/0002_dock_data.sql).
//
// Cómo funciona, por tabla:
//   · "base": lo último que el dock sabe que hay en el servidor (un hash por id), guardado en el
//     store del dock. Con ella se distingue "lo borré yo" de "es nuevo en el servidor", y "lo
//     cambié yo" de "lo cambiaron en otro lado".
//   · Al conectar (y al reconectar) se baja la tabla entera y se mezcla con lo local.
//   · Los cambios locales se suben un momento después (upsert; borrar = marcar deleted_at).
//   · Los cambios de otros dispositivos llegan en tiempo real y se mezclan igual.
//   · Si los dos lados cambiaron lo mismo: en las notas gana la edición más reciente; en lo demás,
//     el servidor.
// La base va ligada al proyecto y al usuario: con otro proyecto u otra cuenta se empieza de cero
// (se sube lo local y se baja lo remoto, sin borrar nada).

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { rawStorage } from "@/lib/cloud";
import { safeLink } from "@/lib/app-inbox";
import { useAppInboxStore, type AppStatus, type InboxApp } from "@/stores/app-inbox.store";
import { useNotesStore, type Note } from "@/stores/notes.store";
import { useRemindersStore, type Reminder, type ReminderRepeat } from "@/stores/reminders.store";
import { useTodoStore, type Task } from "@/stores/todo.store";

type Row = Record<string, unknown> & { id: string; updated_at: string; deleted_at: string | null };
type Item = { id: string };

/** Lo que la sincronización necesita saber de cada tabla */
export interface SyncTable<L extends Item> {
    table: string;
    /** Clave del store del dock (zustand) que guarda estos datos */
    storeKey: string;
    get: () => L[];
    set: (items: L[]) => void;
    subscribe: (onChange: () => void) => () => void;
    hydrated: () => Promise<void>;
    /** null si la fila no es válida (se ignora) */
    fromRow: (row: Row) => L | null;
    /** La fila para el upsert (sin owner: lo pone la base de datos) */
    toRow: (item: L) => Record<string, unknown>;
    /** Lo que cuenta como "cambió" (sin fechas de servidor) */
    content: (item: L) => unknown[];
    /** Lo que no cumple las reglas de la tabla no se sube (p. ej. la nota vacía que se está escribiendo) */
    syncable: (item: L) => boolean;
    /** Si se tiene: en un conflicto gana lo local cuando es más reciente que la fila */
    localUpdatedAt?: (item: L) => number;
    /** Lo nuevo del servidor va al principio o al final de la lista */
    place: "start" | "end";
    /** Datos solo locales que se conservan al reemplazar con la versión del servidor */
    keep?: (local: L, remote: L) => L;
}

// ─── Utilidades ─────────────────────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELETED = "∅"; // en `inflight`: un borrado en camino
const PAGE = 1000;
const FLUSH_DELAY_MS = 1500;

/** FNV-1a de 32 bits: basta para notar cambios, no es criptográfico */
function hashOf(value: unknown): string {
    const text = JSON.stringify(value);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36) + text.length.toString(36);
}

const iso = (ms: number) => new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();
const ms = (value: unknown) => (typeof value === "string" ? Date.parse(value) : NaN);
const str = (value: unknown) => (typeof value === "string" ? value : "");

function persisted(store: { persist: { hasHydrated: () => boolean; onFinishHydration: (fn: () => void) => () => void } }) {
    return () =>
        new Promise<void>((resolve) => {
            if (store.persist.hasHydrated()) return resolve();
            const off = store.persist.onFinishHydration(() => {
                off();
                resolve();
            });
        });
}

// ─── Las tablas ─────────────────────────────────────────────────────────────────────────────────

const notes: SyncTable<Note> = {
    table: "notes",
    storeKey: "my-dock:notes",
    get: () => useNotesStore.getState().notes,
    set: (items) => useNotesStore.setState({ notes: items }),
    subscribe: (fn) =>
        useNotesStore.subscribe((s, prev) => {
            if (s.notes !== prev.notes) fn();
        }),
    hydrated: persisted(useNotesStore),
    fromRow: (row) => {
        const createdAt = ms(row.created_at);
        const updatedAt = ms(row.updated_at);
        if (Number.isNaN(createdAt) || Number.isNaN(updatedAt)) return null;
        return { id: row.id, text: str(row.text), pinned: row.pinned === true, createdAt, updatedAt };
    },
    toRow: (n) => ({ id: n.id, text: n.text, pinned: n.pinned, created_at: iso(n.createdAt), deleted_at: null }),
    content: (n) => [n.text, n.pinned],
    syncable: (n) => n.text.trim() !== "" && n.text.length <= 20_000,
    localUpdatedAt: (n) => n.updatedAt,
    place: "start",
};

const tasks: SyncTable<Task> = {
    table: "tasks",
    storeKey: "my-dock:todo",
    get: () => useTodoStore.getState().tasks,
    set: (items) => useTodoStore.setState({ tasks: items }),
    subscribe: (fn) =>
        useTodoStore.subscribe((s, prev) => {
            if (s.tasks !== prev.tasks) fn();
        }),
    hydrated: persisted(useTodoStore),
    fromRow: (row) => {
        const title = str(row.title);
        if (!title) return null;
        const due = str(row.due_date);
        return { id: row.id, title, done: row.done === true, createdAt: ms(row.created_at) || Date.now(), ...(due ? { dueDate: due } : {}) };
    },
    toRow: (t) => ({ id: t.id, title: t.title, done: t.done, due_date: t.dueDate || null, created_at: iso(t.createdAt), deleted_at: null }),
    content: (t) => [t.title, t.done, t.dueDate || null],
    syncable: (t) => t.title.trim().length > 0 && t.title.length <= 200 && (!t.dueDate || /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)),
    place: "start",
};

const REPEATS: ReminderRepeat[] = ["none", "daily", "weekly"];

const reminders: SyncTable<Reminder> = {
    table: "reminders",
    storeKey: "my-dock:reminders",
    get: () => useRemindersStore.getState().reminders,
    set: (items) => useRemindersStore.setState({ reminders: items }),
    subscribe: (fn) =>
        useRemindersStore.subscribe((s, prev) => {
            if (s.reminders !== prev.reminders) fn();
        }),
    hydrated: persisted(useRemindersStore),
    fromRow: (row) => {
        const text = str(row.text);
        const at = ms(row.at);
        const repeat = REPEATS.find((r) => r === row.repeat);
        if (!text || Number.isNaN(at) || !repeat) return null;
        return { id: row.id, text, at, repeat, done: row.done === true, createdAt: ms(row.created_at) || Date.now() };
    },
    toRow: (r) => ({ id: r.id, text: r.text, at: iso(r.at), repeat: r.repeat, done: r.done, created_at: iso(r.createdAt), deleted_at: null }),
    content: (r) => [r.text, r.at, r.repeat, r.done],
    syncable: (r) => r.text.trim().length > 0 && r.text.length <= 200 && Number.isFinite(r.at) && REPEATS.includes(r.repeat),
    place: "end",
};

const STATUSES: AppStatus[] = ["pending", "installed", "dismissed"];

const inboxApps: SyncTable<InboxApp> = {
    table: "inbox_apps",
    storeKey: "my-dock:app-inbox",
    get: () => useAppInboxStore.getState().apps,
    set: (items) => useAppInboxStore.setState({ apps: items }),
    subscribe: (fn) =>
        useAppInboxStore.subscribe((s, prev) => {
            if (s.apps !== prev.apps) fn();
        }),
    hydrated: persisted(useAppInboxStore),
    fromRow: (row) => {
        const name = str(row.name);
        const status = STATUSES.find((s) => s === row.status);
        if (!name || !status) return null;
        return {
            id: row.id,
            name,
            note: str(row.note),
            link: safeLink(str(row.link)),
            status,
            receivedAt: ms(row.created_at) || Date.now(),
            from: row.sent_from === "dock" ? "dock" : "phone",
        };
    },
    toRow: (a) => ({
        id: a.id,
        name: a.name,
        note: a.note,
        link: a.link,
        status: a.status,
        sent_from: a.from,
        created_at: iso(a.receivedAt),
        deleted_at: null,
    }),
    content: (a) => [a.name, a.note, a.link, a.status],
    syncable: (a) => a.name.trim().length > 0 && a.name.length <= 120 && a.note.length <= 500 && STATUSES.includes(a.status),
    place: "start",
    keep: (local, remote) => ({ ...remote, messageId: local.messageId }), // para no repetir el mensaje de ntfy
};

export const SYNC_TABLES = [notes, tasks, reminders, inboxApps] as const;

// ─── Una tabla ──────────────────────────────────────────────────────────────────────────────────

class TableSync<L extends Item> {
    private base = new Map<string, string>();
    private inflight = new Map<string, string>(); // id → hash (o DELETED) que se está subiendo
    private timer: ReturnType<typeof setTimeout> | undefined;
    private flushing: Promise<void> | null = null;
    private again = false;
    private ready = false;
    private unsubscribe: (() => void) | null = null;
    private readonly baseKey: string;
    private readonly def: SyncTable<L>;
    private readonly client: SupabaseClient;
    private readonly scope: string;
    private readonly onError: (message: string) => void;

    constructor(def: SyncTable<L>, client: SupabaseClient, scope: string, onError: (message: string) => void) {
        this.def = def;
        this.client = client;
        this.scope = scope;
        this.onError = onError;
        this.baseKey = `my-dock:sync:${def.table}`;
    }

    private hash(item: L) {
        return hashOf(this.def.content(item));
    }

    private loadBase() {
        try {
            const saved = JSON.parse(rawStorage.getItem(this.baseKey) ?? "null") as { scope?: string; hashes?: Record<string, string> } | null;
            this.base = saved?.scope === this.scope && saved.hashes ? new Map(Object.entries(saved.hashes)) : new Map();
        } catch {
            this.base = new Map();
        }
    }

    private saveBase() {
        rawStorage.setItem(this.baseKey, JSON.stringify({ scope: this.scope, hashes: Object.fromEntries(this.base) }));
    }

    /** Lo local que se sincroniza, por id */
    private localMap() {
        return new Map(this.def.get().filter((i) => UUID.test(i.id) && this.def.syncable(i)).map((i) => [i.id, i] as const));
    }

    /** Aplica al store lo que llegó del servidor, sin tocar el orden ni lo que no se sincroniza */
    private applyLocal(upserts: Map<string, L>, removals: Set<string>) {
        if (upserts.size === 0 && removals.size === 0) return;
        const current = this.def.get();
        const known = new Set(current.map((i) => i.id));
        const next = current
            .filter((i) => !removals.has(i.id))
            .map((i) => {
                const remote = upserts.get(i.id);
                return remote ? (this.def.keep?.(i, remote) ?? remote) : i;
            });
        const added = [...upserts.values()].filter((i) => !known.has(i.id));
        this.def.set(this.def.place === "start" ? [...added, ...next] : [...next, ...added]);
    }

    /**
     * Mezcla una fila del servidor con lo local. Llena `upserts`/`removals` con lo que hay que
     * cambiar en el store; lo que hay que subir lo encuentra después flush() comparando con la base.
     */
    private merge(row: Row, local: Map<string, L>, upserts: Map<string, L>, removals: Set<string>) {
        const id = row.id;
        if (!UUID.test(id)) return;
        const remote = row.deleted_at ? null : this.def.fromRow(row);
        if (!row.deleted_at && !remote) return; // fila inválida
        const rh = remote ? this.hash(remote) : DELETED;
        const L = local.get(id);
        const lh = L ? this.hash(L) : undefined;
        const b = this.base.get(id);

        // El eco de lo que este dock está subiendo
        if (this.inflight.get(id) === rh) {
            if (remote) this.base.set(id, rh);
            else this.base.delete(id);
            return;
        }

        if (!remote) {
            // Borrado en otro lado: se conserva solo si aquí se editó desde la última vez
            if (L && b !== undefined && lh !== b) return;
            if (L) removals.add(id);
            this.base.delete(id);
            return;
        }

        if (!L) {
            // Está aquí pero todavía no se sube (p. ej. la nota vacía que se está escribiendo)
            if (this.def.get().some((i) => i.id === id)) return;
            // Se borró aquí y el servidor no cambió desde entonces: flush() lo borra allá
            if (b !== undefined && rh === b) return;
            // Nuevo en el servidor (o cambió allá después de borrarlo aquí: gana el servidor)
            upserts.set(id, remote);
            this.base.set(id, rh);
            return;
        }

        if (lh === rh) {
            this.base.set(id, rh);
            return;
        }
        if (lh === b) {
            // Solo cambió en el servidor
            upserts.set(id, remote);
            this.base.set(id, rh);
            return;
        }
        if (rh === b) return; // solo cambió aquí: flush() lo sube

        // Cambió en los dos lados
        const localAt = this.def.localUpdatedAt?.(L);
        if (localAt !== undefined && localAt > ms(row.updated_at)) return; // gana lo local
        upserts.set(id, remote);
        this.base.set(id, rh);
    }

    async start() {
        await this.def.hydrated();
        this.loadBase();
        this.ready = true;
        this.unsubscribe = this.def.subscribe(() => this.schedule());
    }

    stop() {
        this.ready = false;
        clearTimeout(this.timer);
        this.unsubscribe?.();
        this.unsubscribe = null;
    }

    /** Baja la tabla entera, la mezcla y sube lo pendiente */
    async fullSync() {
        if (!this.ready) return;
        const rows: Row[] = [];
        for (let from = 0; ; from += PAGE) {
            const { data, error } = await this.client.from(this.def.table).select("*").order("id").range(from, from + PAGE - 1);
            if (error) throw new Error(`${this.def.table}: ${error.message}`);
            rows.push(...((data ?? []) as Row[]));
            if (!data || data.length < PAGE) break;
        }
        if (!this.ready) return;

        // Seguridad: si el servidor está vacío pero la base dice que había datos, se trata como un
        // proyecto nuevo (se sube todo) en vez de borrar lo local
        if (rows.length === 0 && this.base.size > 0) this.base.clear();

        const local = this.localMap();
        const upserts = new Map<string, L>();
        const removals = new Set<string>();
        const seen = new Set<string>();
        for (const row of rows) {
            seen.add(row.id);
            this.merge(row, local, upserts, removals);
        }
        // En la base pero ya no en el servidor: se purgó allá (borrado hace más de 30 días)
        for (const id of [...this.base.keys()]) {
            if (seen.has(id)) continue;
            this.base.delete(id);
            if (local.has(id)) removals.add(id);
        }
        this.applyLocal(upserts, removals);
        this.saveBase();
        await this.flush();
    }

    /** Un cambio que llegó en tiempo real */
    applyRemote(row: Row) {
        if (!this.ready) return;
        const upserts = new Map<string, L>();
        const removals = new Set<string>();
        this.merge(row, this.localMap(), upserts, removals);
        this.applyLocal(upserts, removals);
        this.saveBase();
    }

    private schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.flush().catch((e: Error) => this.onError(e.message)), FLUSH_DELAY_MS);
    }

    /** Sube lo que cambió aquí desde la última vez */
    flush(): Promise<void> {
        if (!this.ready) return Promise.resolve();
        if (this.flushing) {
            this.again = true;
            return this.flushing;
        }
        this.flushing = this.push().finally(() => {
            this.flushing = null;
            if (this.again) {
                this.again = false;
                this.schedule();
            }
        });
        return this.flushing;
    }

    private async push() {
        const local = this.localMap();
        const upserts = [...local.values()].filter((i) => this.base.get(i.id) !== this.hash(i));
        // Borrar solo lo que de verdad ya no está (no lo que dejó de ser sincronizable, como una
        // nota que se vació mientras se escribe: esa se borra cuando el editor la quita)
        const present = new Set(this.def.get().map((i) => i.id));
        const deletes = [...this.base.keys()].filter((id) => !present.has(id));
        if (upserts.length === 0 && deletes.length === 0) return;

        if (upserts.length > 0) {
            const hashes = new Map(upserts.map((i) => [i.id, this.hash(i)] as const));
            hashes.forEach((h, id) => this.inflight.set(id, h));
            const { error } = await this.client.from(this.def.table).upsert(upserts.map(this.def.toRow), { onConflict: "id" });
            hashes.forEach((_, id) => this.inflight.delete(id));
            if (error) throw new Error(`${this.def.table}: ${error.message}`);
            hashes.forEach((h, id) => this.base.set(id, h));
        }

        if (deletes.length > 0) {
            deletes.forEach((id) => this.inflight.set(id, DELETED));
            const { error } = await this.client.from(this.def.table).update({ deleted_at: new Date().toISOString() }).in("id", deletes);
            deletes.forEach((id) => this.inflight.delete(id));
            if (error) throw new Error(`${this.def.table}: ${error.message}`);
            deletes.forEach((id) => this.base.delete(id));
        }
        this.saveBase();
    }
}

// ─── Todas las tablas ───────────────────────────────────────────────────────────────────────────

export interface SyncCallbacks {
    onState: (state: "syncing" | "synced" | "error", error?: string) => void;
}

/** La sincronización de un usuario: se crea al entrar y se detiene al salir */
export class CloudSync {
    private readonly tables: TableSync<Item>[];
    private channel: RealtimeChannel | null = null;
    private running: Promise<void> | null = null;
    private stopped = false;
    private readonly client: SupabaseClient;
    private readonly callbacks: SyncCallbacks;
    readonly userId: string;

    constructor(client: SupabaseClient, userId: string, projectUrl: string, callbacks: SyncCallbacks) {
        this.client = client;
        this.userId = userId;
        this.callbacks = callbacks;
        const scope = `${projectUrl}|${userId}`;
        const onError = (message: string) => callbacks.onState("error", message);
        this.tables = SYNC_TABLES.map((def) => new TableSync(def as unknown as SyncTable<Item>, client, scope, onError));
    }

    async start() {
        await Promise.all(this.tables.map((t) => t.start()));
        if (this.stopped) return;

        let channel = this.client.channel(`dock-sync-${this.userId}`);
        SYNC_TABLES.forEach((def, i) => {
            channel = channel.on(
                "postgres_changes",
                { event: "*", schema: "public", table: def.table, filter: `owner=eq.${this.userId}` },
                (payload) => {
                    // DELETE (purga) no trae la fila completa: lo recoge la siguiente sincronización
                    if (payload.eventType === "DELETE") return;
                    this.tables[i].applyRemote(payload.new as Row);
                }
            );
        });
        this.channel = channel.subscribe((status, err) => {
            if (this.stopped) return;
            if (status === "SUBSCRIBED") void this.syncAll(); // también al reconectar: lo que se perdió
            else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") this.callbacks.onState("error", err?.message ?? "Sin conexión en tiempo real");
        });
        // Aunque el tiempo real tarde o falle, los datos se cargan
        void this.syncAll();
    }

    /** Baja y sube todo; si ya hay una en curso, espera a esa */
    syncAll(): Promise<void> {
        if (this.stopped) return Promise.resolve();
        if (this.running) return this.running;
        this.callbacks.onState("syncing");
        this.running = (async () => {
            try {
                for (const table of this.tables) await table.fullSync();
                if (!this.stopped) this.callbacks.onState("synced");
            } catch (e) {
                if (!this.stopped) this.callbacks.onState("error", e instanceof Error ? e.message : String(e));
            } finally {
                this.running = null;
            }
        })();
        return this.running;
    }

    stop() {
        this.stopped = true;
        this.tables.forEach((t) => t.stop());
        if (this.channel) void this.client.removeChannel(this.channel);
        this.channel = null;
    }
}
