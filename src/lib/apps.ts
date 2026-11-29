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

export async function launchPinned(item: PinnedApp) {
    const api = window.dockApi;
    if (!api) return { ok: false, message: "Solo en la app de escritorio" };
    return api.launchApp({ kind: item.kind, target: item.target });
}
