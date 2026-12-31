import { useEffect } from "react";
import { luminance } from "@/lib/color";
import { PRESETS } from "@/lib/themes";
import { useNotificationStore } from "@/stores/notification.store";
import { useThemeStore } from "@/stores/theme.store";
import type { TopBarRequest } from "@/types/topbar";

const LIGHT = "light";
const DARK = "dark";

/** El tema oscuro que había antes de pasar a Claro desde la barra (para volver a él) */
let previousDark: string | null = null;

const isDarkPreset = (id: string | null) => {
    const preset = PRESETS.find((p) => p.id === id);
    return !!preset && luminance(preset.pill.text) > 0.4; // texto claro: tema oscuro
};

/**
 * «Modo oscuro» de los ajustes rápidos: Windows ya cambió (quick.rs) y el dock lo sigue si va en un
 * tema de los suyos: a Claro desde uno oscuro y, al volver, al oscuro que tenías (o a Oscuro). Un
 * tema personalizado o el de Windows se queda como está
 */
export function followDarkMode(dark: boolean) {
    const { presetId, applyPreset } = useThemeStore.getState();
    if (dark && presetId === LIGHT) {
        applyPreset(previousDark ?? DARK);
        previousDark = null;
    } else if (!dark && isDarkPreset(presetId)) {
        previousDark = presetId;
        applyPreset(LIGHT);
    }
}

/** En el dock: lo que pide la barra superior, que no guarda nada (los avisos y el tema son del dock) */
export function useTopBarRequests() {
    useEffect(
        () =>
            window.dockApi?.topbar?.onRequest((request: TopBarRequest) => {
                const notifications = useNotificationStore.getState();
                if (request.type === "notification-dismiss") notifications.dismissNotification(String(request.id));
                else if (request.type === "notifications-clear") notifications.clearNotifications();
                else if (request.type === "theme-dark") followDarkMode(Boolean(request.dark));
            }),
        []
    );
}
