import { useCallback, useEffect, useState } from "react";
import type { DockDisplaySettings, DockDisplayState, DockLoginItem } from "@/types/display";

// Estado del monitor del dock y del inicio con Windows; vive en el proceso principal
export function useDockDisplay() {
    const api = window.dockApi;
    const [state, setState] = useState<DockDisplayState | null>(null);
    const [login, setLogin] = useState<DockLoginItem | null>(null);

    useEffect(() => {
        if (!api) return;
        api.getDisplay().then(setState).catch(() => {});
        api.getLoginItem().then(setLogin).catch(() => {});
        // Conectar/desconectar monitores o cambiar su resolución actualiza la lista al momento
        return api.onDisplay(setState);
    }, [api]);

    const update = useCallback(
        async (patch: Partial<DockDisplaySettings>) => {
            if (!api) return;
            // Optimista: la UI responde al instante; la respuesta trae el estado real
            setState((s) => (s ? { ...s, settings: { ...s.settings, ...patch } } : s));
            const next = await api.setDisplay(patch);
            if (next) setState(next);
        },
        [api]
    );

    const setOpenAtLogin = useCallback(
        async (openAtLogin: boolean) => {
            if (!api) return;
            setLogin((l) => (l ? { ...l, openAtLogin } : l));
            setLogin(await api.setLoginItem(openAtLogin));
        },
        [api]
    );

    return { available: !!api, state, login, update, setOpenAtLogin };
}
