// Iconos de Windows para archivos y programas del buscador. Se piden al abrirse la fila (de pocos
// en pocos, para no atascar al helper) y se recuerdan: los documentos, por su extensión; los
// programas, accesos directos y carpetas, uno a uno.

import { useEffect, useSyncExternalStore } from "react";

// Cada uno con su propio icono
const OWN_ICON = new Set(["exe", "lnk", "ico", "url", "appref-ms", "msc", "cpl", "scr", "msi"]);
const MAX_CACHED = 400;
const PARALLEL = 4;

const cache = new Map<string, string | null>(); // null: no tiene (o no se pudo leer)
const queue: { key: string; path: string }[] = [];
const queued = new Set<string>();
const listeners = new Set<() => void>();
let running = 0;

function keyOf(path: string, isFolder: boolean) {
    if (isFolder) return path.toLowerCase();
    const name = path.slice(path.lastIndexOf("\\") + 1);
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
    return !ext || OWN_ICON.has(ext) ? path.toLowerCase() : `.${ext}`;
}

function remember(key: string, icon: string | null) {
    cache.set(key, icon);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
    listeners.forEach((l) => l());
}

function pump() {
    const api = window.dockApi?.search;
    while (api && running < PARALLEL && queue.length > 0) {
        const { key, path } = queue.shift()!;
        running++;
        void api
            .icon(path)
            .catch(() => null)
            .then((icon) => {
                running--;
                queued.delete(key);
                remember(key, icon);
                pump();
            });
    }
}

function request(key: string, path: string) {
    if (cache.has(key) || queued.has(key)) return;
    queued.add(key);
    queue.push({ key, path });
    pump();
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

/** El icono de Windows de `path` (data URL), o null mientras llega o si no tiene */
export function useShellIcon(path: string | undefined, isFolder = false): string | null {
    const key = path ? keyOf(path, isFolder) : "";
    const icon = useSyncExternalStore(subscribe, () => (key ? cache.get(key) ?? null : null));
    useEffect(() => {
        if (path) request(key, path);
    }, [key, path]);
    return icon;
}

/** Al cerrar el buscador: lo pendiente ya no hace falta */
export function cancelPendingIcons() {
    for (const { key } of queue) queued.delete(key);
    queue.length = 0;
}
