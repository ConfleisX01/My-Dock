import { useAppsStore } from "@/stores/apps.store";
import type { InstalledApp, PinnedApp } from "@/types/apps";

/** Fija una app instalada: aparece al momento con su icono pequeño y luego se cambia por uno nítido */
export async function pinInstalledApp(app: InstalledApp) {
    const store = useAppsStore.getState();
    const id = store.pin({ kind: "app", target: app.id, name: app.name, icon: app.icon });
    if (!id) return;
    const icon = await window.dockApi?.getAppIcon(app.id).catch(() => null);
    if (icon) useAppsStore.getState().setIcon(id, icon);
}

/** Fija un ejecutable o acceso directo elegido con el diálogo de archivos */
export async function pinFromFile() {
    const item = await window.dockApi?.pickAppFile();
    if (item) useAppsStore.getState().pin(item);
}

/**
 * Fija lo que hay en la barra de tareas de Windows (sus accesos directos). Devuelve cuántas se
 * añadieron (las que ya estaban no cuentan) o null si no se pudo leer.
 */
export async function importWindowsPins() {
    const items = await window.dockApi?.getWindowsPins?.().catch(() => null);
    if (!items) return null;
    const { pin } = useAppsStore.getState();
    return items.filter((item) => pin(item) !== null).length;
}

/**
 * Clic en una app de la barra: si ya está abierta, al frente (o se minimiza si ya lo estaba);
 * si no, se lanza. Con un preload antiguo, como antes: siempre lanzar.
 */
export async function activatePinned(item: PinnedApp) {
    const api = window.dockApi;
    if (!api) return { ok: false, action: undefined, message: "Solo en la app de escritorio" };
    if (!api.activateApp) return { ...(await api.launchApp({ kind: item.kind, target: item.target })), action: "launched" as const };
    return api.activateApp({ kind: item.kind, target: item.target });
}

/** Siempre una instancia nueva (clic central), aunque ya esté abierta */
export async function launchPinned(item: PinnedApp) {
    const api = window.dockApi;
    if (!api) return { ok: false, message: "Solo en la app de escritorio" };
    return api.launchApp({ kind: item.kind, target: item.target });
}
