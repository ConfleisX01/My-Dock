import { useCallback, useEffect, useRef, useState } from "react";
import { useHueStore } from "@/stores/hue.store";
import { usePrivacyStore } from "@/stores/privacy.store";
import { useSystemStore } from "@/stores/system.store";
import type { TopBarStatus } from "@/types/topbar";

/** El teclado, los escritorios y la red: Rust los mira y los manda cuando cambian */
export function useTopBarStatus() {
    const [status, setStatus] = useState<TopBarStatus | null>(null);
    useEffect(() => window.dockApi?.topbar?.onStatus(setStatus), []);
    return status;
}

/**
 * Un clic fuera de la barra y de lo que tiene abierto. La ventana no se activa al pulsarla, así que
 * la página no se entera de los clics en otro sitio: avisa Rust (click_through.rs). Los que caen en
 * otra parte de la ventana del escritorio (los widgets, la barra de tareas) sí llegan a la página.
 * Lo que va en un portal (fuera de las partes) no cuenta: puede ser de un menú de la barra
 */
export function useOutsideClick(on: boolean, callback: () => void) {
    const latest = useRef(callback);
    useEffect(() => {
        latest.current = callback;
    });
    useEffect(() => {
        if (!on) return;
        const down = (e: PointerEvent) => {
            const part = e.target instanceof Element ? e.target.closest("[data-desk-part]") : null;
            if (part && part.getAttribute("data-desk-part") !== "topbar") latest.current();
        };
        document.addEventListener("pointerdown", down, true);
        const off = window.dockApi?.topbar?.onOutside(() => latest.current());
        return () => {
            document.removeEventListener("pointerdown", down, true);
            off?.();
        };
    }, [on]);
}

/**
 * El monitor del sistema mientras se ve en la barra. El helper mide para todas las ventanas a la
 * vez, al ritmo de la que lo pide más seguido (src-tauri/src/media.rs)
 */
export function useBarStats(on: boolean, every: number) {
    useEffect(() => window.dockApi?.onSystemStats?.(useSystemStore.getState().push), []);
    useEffect(() => {
        window.dockApi?.mediaCommand(`stats ${on ? every : 0}`);
    }, [on, every]);
    useEffect(() => () => window.dockApi?.mediaCommand("stats 0"), []);
}

/** El micrófono y la cámara en uso (sin las actividades del dock: eso lo avisa él) */
export function usePrivacyFeed() {
    useEffect(() => window.dockApi?.onPrivacy?.((state) => usePrivacyStore.getState().set(state)), []);
}

/** La luz Hue en vivo. El servicio lo enciende y lo apaga el dock: aquí solo se escucha */
export function useHueLive(on: boolean) {
    useEffect(() => {
        const api = window.dockApi?.hue;
        if (!api || !on) return;
        const store = useHueStore.getState();
        let alive = true;
        void api.get().then((snapshot) => alive && snapshot && store.hydrate(snapshot));
        const offs = [api.onStatus(store.setStatus), api.onState(store.setState), api.onCatalog(store.setCatalog)];
        return () => {
            alive = false;
            offs.forEach((off) => off());
        };
    }, [on]);
}

/** Si la cámara de la entrada tiene sus datos (se vuelve a mirar cada vez que `check` cambia) */
export function useCameraReady(on: boolean, check: unknown) {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        const api = window.dockApi?.camera;
        if (!on || !api) return;
        let alive = true;
        api.config().then((config) => alive && setReady(config.configured && !config.rejected), () => alive && setReady(false));
        return () => {
            alive = false;
        };
    }, [on, check]);
    return on && ready;
}

/**
 * `fn` como mucho una vez cada `ms` mientras se sigue llamando (al arrastrar una barra de volumen) y
 * siempre con el último valor al final
 */
export function useThrottle<T>(fn: (value: T) => void, ms: number) {
    const latest = useRef(fn);
    const state = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | undefined; pending: { value: T } | null }>({ last: 0, timer: undefined, pending: null });
    useEffect(() => {
        latest.current = fn;
    });
    useEffect(() => {
        const s = state.current;
        return () => clearTimeout(s.timer);
    }, []);
    return useCallback((value: T) => {
        const s = state.current;
        const wait = s.last + ms - Date.now();
        if (wait <= 0) {
            clearTimeout(s.timer);
            s.timer = undefined;
            s.pending = null;
            s.last = Date.now();
            latest.current(value);
            return;
        }
        s.pending = { value };
        s.timer ??= setTimeout(() => {
            s.timer = undefined;
            if (!s.pending) return;
            const { value: last } = s.pending;
            s.pending = null;
            s.last = Date.now();
            latest.current(last);
        }, wait);
    }, [ms]);
}
