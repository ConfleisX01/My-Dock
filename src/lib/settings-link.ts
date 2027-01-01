import { useEffect } from "react";
import { getCloudClient, sendCloudTest } from "@/lib/cloud";
import { backupSettings, restoreSettings } from "@/lib/cloud-backup";
import { showTestAiNotification } from "@/lib/ai-notifications";
import { buildAiSnapshot } from "@/lib/ai-snapshot";
import { showBankAlert } from "@/lib/bank-alert";
import { noteCamera, refreshCamera } from "@/lib/camera";
import { noteSession, refreshSession } from "@/lib/delivery-map";
import { currentView } from "@/lib/tauri-bridge";
import { syncFeeds } from "@/hooks/useCalendar";
import { syncNow } from "@/hooks/useCloudSync";
import { readPurchases } from "@/hooks/useMercadoLibreLinks";
import { openPackageOrders, showPackageAlert } from "@/hooks/usePackageAlerts";
import { showSubscriptionAlert } from "@/hooks/useSubscriptionReminders";
import { useAppInboxStore } from "@/stores/app-inbox.store";
import { useAppsStore } from "@/stores/apps.store";
import { useCalendarStore } from "@/stores/calendar.store";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useClockStore } from "@/stores/clock.store";
import { useCloudStore } from "@/stores/cloud.store";
import { useDndStore } from "@/stores/dnd.store";
import { useExpensesStore } from "@/stores/expenses.store";
import { useGameModeStore } from "@/stores/game-mode.store";
import { useHueStore } from "@/stores/hue.store";
import { useNotesStore } from "@/stores/notes.store";
import { useNotificationMetaStore } from "@/stores/notification-meta.store";
import { useNotificationStore } from "@/stores/notification.store";
import { usePackagesStore } from "@/stores/packages.store";
import { usePaletteStore } from "@/stores/palette.store";
import { useProductivityStore } from "@/stores/productivity.store";
import { useRemindersStore } from "@/stores/reminders.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useShortcutStatusStore } from "@/stores/shortcut-status.store";
import { useSubscriptionsStore } from "@/stores/subscriptions.store";
import { useThemeStore } from "@/stores/theme.store";
import { useTimerStore } from "@/stores/timer.store";
import { useToastStore } from "@/stores/toast.store";
import { useTodoStore } from "@/stores/todo.store";
import { useUpdaterStore } from "@/stores/updater.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// La ventana de Configuración (src-tauri/src/settings_window.rs) es otra página, con sus propios
// stores. Tres maneras de que vea y cambie lo mismo que el dock:
//
// 1. Los ajustes guardados (SHARED_STORES): los escribe ella misma y el dock los vuelve a leer al
//    cambiar (store:changed, como la barra de tareas); y al revés.
// 2. Lo que el dock lleva en vivo (MIRRORED: la luz, las actualizaciones, la nube…): el dock le
//    manda su estado cada vez que cambia, y sus acciones se ejecutan en el dock. ACTIONS_ONLY, igual
//    pero sin el estado (los avisos y las píldoras: solo hace falta abrirlos).
// 3. Lo que solo puede hacer el dock (DOCK_ACTIONS: las tarjetas de prueba, la sesión de la nube,
//    tu lista de Mercado Libre…): `dock.x()` lo pide al dock y espera la respuesta.
//
// Fuera de la ventana de Configuración (el dock, o el navegador) todo se hace aquí mismo.

/** Lo mínimo de un store de zustand */
interface AnyStore {
    getState: () => object;
    setState: (partial: object) => void;
    subscribe: (listener: () => void) => () => void;
}

/** Los stores guardados que se cambian en Configuración: las dos ventanas los vuelven a leer */
export const SHARED_STORES = [
    useSettingsStore, useThemeStore, useAppsStore, useNotificationStore, usePackagesStore, useExpensesStore, useSubscriptionsStore,
    useCalendarStore, useClockStore, useDndStore, useTimerStore, useRemindersStore, useNotesStore, useTodoStore, usePaletteStore,
] as const;

const MIRRORED: Record<string, AnyStore> = {
    hue: useHueStore,
    updater: useUpdaterStore,
    shortcuts: useShortcutStatusStore,
    notificationMeta: useNotificationMetaStore,
    clipboard: useClipboardStore,
    productivity: useProductivityStore,
    gameMode: useGameModeStore,
    appInbox: useAppInboxStore,
    cloud: useCloudStore,
};

const ACTIONS_ONLY: Record<string, AnyStore> = {
    toast: useToastStore,
    widgets: useWidgetsStore,
};

/** El cliente de la nube del dock: uno solo (dos se pisarían al renovar la sesión) */
function cloudClient() {
    const { projectUrl, anonKey } = useCloudStore.getState();
    if (!projectUrl || !anonKey) throw new Error("Falta el proyecto de Supabase");
    return getCloudClient(projectUrl, anonKey);
}

const DOCK_ACTIONS = {
    showPackageAlert,
    openPackageOrders,
    showSubscriptionAlert,
    showBankAlert,
    showTestAiNotification,
    /** Lo que el dock le contaría a la IA (para verlo en Configuración con la API apagada) */
    aiSnapshot: () => buildAiSnapshot(null),
    syncFeeds,
    syncNow,
    readPurchases,
    noteCamera,
    refreshCamera,
    noteSession,
    refreshSession,
    cloudTest: () => sendCloudTest(cloudClient()),
    cloudSignIn: async (email: string, password: string) => (await cloudClient().auth.signInWithPassword({ email, password })).error?.message ?? null,
    cloudSignOut: async () => {
        await cloudClient().auth.signOut({ scope: "local" });
    },
    cloudBackup: () => backupSettings(cloudClient()),
    cloudRestore: () => restoreSettings(cloudClient()),
};

type Remote<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never };

type Message =
    | { kind: "hello" }
    | { kind: "bye" }
    | { kind: "call"; id: number; name: string; args: unknown[] }
    | { kind: "reply"; id: number; ok: boolean; value?: unknown; error?: unknown }
    | { kind: "state"; store: string; state: Record<string, unknown> };

const isMessage = (value: unknown): value is Message => typeof value === "object" && value !== null && typeof (value as { kind?: unknown }).kind === "string";

export const inSettingsWindow = () => currentView() === "settings";

/** Solo los datos (las acciones no viajan) */
const dataOf = (state: object) => Object.fromEntries(Object.entries(state).filter(([, v]) => typeof v !== "function"));

// --- En la ventana de Configuración ------------------------------------------------------------

/** La respuesta del dock: leer tu lista de Mercado Libre puede tardar */
const CALL_TIMEOUT_MS = 120_000;
let seq = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }>();

function call(name: string, args: unknown[]): Promise<unknown> {
    const api = window.dockApi?.settings;
    if (!api) return Promise.reject(new Error("Sin el dock"));
    const id = ++seq;
    return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        api.send("dock", { kind: "call", id, name, args } satisfies Message);
        window.setTimeout(() => waiting.delete(id) && reject(new Error("El dock no respondió")), CALL_TIMEOUT_MS);
    });
}

/** Lo que solo hace el dock. En el dock (y en el navegador) se ejecuta aquí */
export const dock = Object.fromEntries(
    Object.entries(DOCK_ACTIONS).map(([name, run]) => [
        name,
        (...args: unknown[]) => (inSettingsWindow() ? call(name, args) : Promise.resolve().then(() => (run as (...a: unknown[]) => unknown)(...args))),
    ])
) as Remote<typeof DOCK_ACTIONS>;

/** Conecta la ventana de Configuración con el dock: sus acciones y su estado en vivo */
export function connectToDock(): () => void {
    const api = window.dockApi?.settings;
    if (!api) return () => {};
    for (const [name, store] of Object.entries({ ...MIRRORED, ...ACTIONS_ONLY })) {
        const actions = Object.entries(store.getState()).filter(([, v]) => typeof v === "function");
        store.setState(Object.fromEntries(actions.map(([key]) => [key, (...args: unknown[]) => call(`store:${name}:${key}`, args)])));
    }
    const off = api.onMessage((message) => {
        if (!isMessage(message)) return;
        if (message.kind === "state") {
            const store = MIRRORED[message.store];
            if (store && typeof message.state === "object" && message.state) store.setState(message.state);
        } else if (message.kind === "reply") {
            const entry = waiting.get(message.id);
            if (!entry) return;
            waiting.delete(message.id);
            if (message.ok) entry.resolve(message.value);
            else entry.reject(message.error);
        }
    });
    const bye = () => api.send("dock", { kind: "bye" } satisfies Message);
    window.addEventListener("beforeunload", bye);
    api.send("dock", { kind: "hello" } satisfies Message);
    return () => {
        off();
        window.removeEventListener("beforeunload", bye);
        bye();
    };
}

export function useDockConnection() {
    useEffect(() => connectToDock(), []);
}

// --- En el dock --------------------------------------------------------------------------------

/** Tras el último cambio de un store, cuánto se espera para mandarlo (junta los seguidos) */
const PUSH_MS = 30;

function run(name: string, args: unknown[]): unknown {
    const [prefix, storeName, key] = name.split(":");
    if (prefix === "store" && storeName && key) {
        const store = MIRRORED[storeName] ?? ACTIONS_ONLY[storeName];
        const action = store ? (store.getState() as Record<string, unknown>)[key] : undefined;
        if (typeof action !== "function") throw new Error(`No existe ${name}`);
        return (action as (...a: unknown[]) => unknown)(...args);
    }
    const action = (DOCK_ACTIONS as Record<string, unknown>)[name];
    if (typeof action !== "function") throw new Error(`No existe ${name}`);
    return (action as (...a: unknown[]) => unknown)(...args);
}

/** Atiende a la ventana de Configuración: le manda lo que lleva en vivo y hace lo que pide */
export function serveSettings(): () => void {
    const api = window.dockApi?.settings;
    if (!api) return () => {};
    const send = (message: Message) => api.send("settings", message);
    // Solo con la ventana abierta (dijo hola y no se ha despedido)
    let open = false;
    const timers = new Map<string, number>();
    const push = (name: string) => send({ kind: "state", store: name, state: dataOf(MIRRORED[name].getState()) });
    const flush = () => {
        for (const [name, timer] of timers) {
            window.clearTimeout(timer);
            push(name);
        }
        timers.clear();
    };
    const offs = Object.entries(MIRRORED).map(([name, store]) =>
        store.subscribe(() => {
            if (!open || timers.has(name)) return;
            timers.set(name, window.setTimeout(() => {
                timers.delete(name);
                push(name);
            }, PUSH_MS));
        })
    );
    const off = api.onMessage((message) => {
        if (!isMessage(message)) return;
        if (message.kind === "hello") {
            open = true;
            for (const name of Object.keys(MIRRORED)) push(name);
        } else if (message.kind === "bye") {
            open = false;
        } else if (message.kind === "call") {
            const args = Array.isArray(message.args) ? message.args : [];
            void Promise.resolve()
                .then(() => run(message.name, args))
                .then(
                    (value) => {
                        // Primero el estado que cambió, para que al responder ya lo tenga
                        flush();
                        send({ kind: "reply", id: message.id, ok: true, value: value ?? null });
                    },
                    (err: unknown) => {
                        flush();
                        send({ kind: "reply", id: message.id, ok: false, error: err instanceof Error ? err.message : String(err) });
                    }
                );
        }
    });
    return () => {
        off();
        offs.forEach((o) => o());
        timers.forEach((t) => window.clearTimeout(t));
    };
}

/** En el dock: atender a la ventana de Configuración */
export function useSettingsWindowServer() {
    useEffect(() => serveSettings(), []);
}
