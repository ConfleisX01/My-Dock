import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BatteryState, TrayClick, TrayIconInfo } from "@/types/taskbar";

// Lo que la barra de tareas y la barra superior leen de Windows cada poco: la bandeja, la batería
// y la papelera. Bajo la barra superior lo lee ella y la barra de tareas no (no lo enseña)

const taskbar = () => window.dockApi?.taskbar;

const TRAY_POLL_MS = 2000;
// Sin iconos que leer (Windows 11 no tiene esas barras): se sigue mirando, pero de tarde en tarde
const TRAY_EMPTY_POLL_MS = 30_000;
const TRAY_AFTER_CLICK_MS = 600; // un clic suele cambiar el icono o su texto
const BATTERY_POLL_MS = 30_000;
const BIN_POLL_MS = 5000;

/**
 * Llama a `read` ahora y luego cada `every()` ms (se vuelve a preguntar tras cada lectura). Con la
 * ventana escondida (la barra apartada hasta cerrarse) se para y al volver lee al momento.
 */
export function usePolling(on: boolean, read: (alive: () => boolean) => Promise<unknown> | void, every: () => number, deps: readonly unknown[]) {
    useEffect(() => {
        if (!on) return;
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        // Una sola lectura a la vez: si la ventana se esconde y vuelve a verse mientras una sigue en
        // curso, sin esto quedaban dos cadenas de lecturas (y se leía el doble de veces)
        let reading = false;
        let again = false;
        const tick = async () => {
            clearTimeout(timer);
            if (!alive || document.hidden) return;
            if (reading) {
                again = true; // al terminar la de ahora se vuelve a leer al momento
                return;
            }
            reading = true;
            try {
                await read(() => alive);
            } finally {
                reading = false;
            }
            if (!alive || document.hidden) return;
            if (again) {
                again = false;
                void tick();
                return;
            }
            timer = setTimeout(tick, every());
        };
        const onVisibility = () => {
            if (!document.hidden) void tick();
            else clearTimeout(timer);
        };
        document.addEventListener("visibilitychange", onVisibility);
        void tick();
        return () => {
            alive = false;
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", onVisibility);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [on, ...deps]);
}

// Sin cambios, la misma lista: la barra no se vuelve a pintar cada 2 s
const sameIcons = (a: TrayIconInfo[] | null, b: TrayIconInfo[]) =>
    (a ?? []).length === b.length &&
    (a ?? []).every((x, i) => x.key === b[i].key && x.tip === b[i].tip && x.icon === b[i].icon && x.hidden === b[i].hidden);

/** Iconos de la bandeja de Windows, cada 2 s (null: no se pueden leer, p. ej. en Windows 11) */
export function useTrayIcons(on: boolean) {
    const [icons, setIcons] = useState<TrayIconInfo[] | null>(null);
    const [nudge, setNudge] = useState(0);
    const empty = useRef(false);
    usePolling(
        on,
        (alive) =>
            taskbar()
                ?.trayIcons()
                .then((list) => {
                    empty.current = list.length === 0;
                    if (alive()) setIcons((prev) => (sameIcons(prev, list) ? prev : list.length ? list : null));
                }, () => {}),
        () => (empty.current ? TRAY_EMPTY_POLL_MS : TRAY_POLL_MS),
        [nudge]
    );
    const click = useCallback((key: string, c: TrayClick) => {
        void taskbar()?.trayClick(key, c);
        setTimeout(() => setNudge((n) => n + 1), TRAY_AFTER_CLICK_MS);
    }, []);
    return { icons: on ? icons : null, click };
}

/** Lo que dice la batería al pasar el puntero (y a un lector de pantalla) */
export const batteryLabel = (battery: BatteryState) =>
    `Batería${battery.percent == null ? "" : ` al ${battery.percent} %`}${battery.charging ? ", cargando" : ""}`;

/** Carga de la batería, cada 30 s (null mientras no se sepa) */
export function useBattery(on: boolean) {
    const [battery, setBattery] = useState<BatteryState | null>(null);
    usePolling(
        on,
        (alive) =>
            taskbar()
                ?.battery()
                .then((b) => alive() && setBattery((prev) => (prev && prev.present === b.present && prev.percent === b.percent && prev.charging === b.charging ? prev : b)), () => {}),
        () => BATTERY_POLL_MS,
        []
    );
    return on ? battery : null;
}

/** La papelera al final de la barra: si tiene algo y el icono de Windows que le toca */
export interface RecycleBinState {
    /** null mientras no se sepa */
    full: boolean | null;
    /** El de Windows (vacía o llena); null: la barra pone uno suyo */
    icon: string | null;
}

/** La papelera, cada 5 s; sus dos iconos se piden una vez */
export function useRecycleBin(on: boolean): RecycleBinState | null {
    const [full, setFull] = useState<boolean | null>(null);
    const [icons, setIcons] = useState<{ empty: string | null; full: string | null } | null>(null);
    useEffect(() => {
        if (!on || icons) return;
        let alive = true;
        void taskbar()
            ?.recycleBinIcons()
            .then((found) => alive && setIcons(found), () => {});
        return () => {
            alive = false;
        };
    }, [on, icons]);
    usePolling(
        on,
        (alive) =>
            taskbar()
                ?.recycleBinFull()
                .then((f) => alive() && setFull(f), () => {}),
        () => BIN_POLL_MS,
        []
    );
    const icon = (full ? icons?.full : icons?.empty) ?? null;
    // El mismo objeto mientras no cambie: la barra no se vuelve a pintar cada 5 s
    return useMemo(() => (on ? { full, icon } : null), [on, full, icon]);
}
