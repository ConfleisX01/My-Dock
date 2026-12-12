import { useEffect } from "react";
import { useActivityStore } from "@/stores/activity.store";
import { usePrivacyStore } from "@/stores/privacy.store";
import { useSettingsStore } from "@/stores/settings.store";
import type { PrivacyApp, PrivacyState } from "@/types/media";

// Apps que acaban de empezar a usarlo (estaban fuera de la lista anterior)
const started = (now: PrivacyApp[], before: PrivacyApp[]) => now.filter((a) => !before.some((b) => b.id === a.id));

/**
 * Micrófono y cámara en uso: guarda el estado (lo muestra la píldora de privacidad) y avisa con
 * una actividad breve cuando una app empieza a usarlos.
 */
export function usePrivacy() {
    useEffect(() => {
        let first = true; // el estado inicial no es "empezar a usar"
        return window.dockApi?.onPrivacy?.((state: PrivacyState | null) => {
            const before = usePrivacyStore.getState();
            usePrivacyStore.getState().set(state);
            if (first || !state) {
                first = false;
                return;
            }
            if (!useSettingsStore.getState().activities.privacy) return;
            const show = useActivityStore.getState().show;
            // La cámara importa más: si empiezan las dos a la vez, se avisa de ella
            const camera = started(state.camera, before.camera)[0];
            const microphone = started(state.microphone, before.microphone)[0];
            if (camera) show({ kind: "privacy", device: "camera", app: camera.name });
            else if (microphone) show({ kind: "privacy", device: "microphone", app: microphone.name });
        });
    }, []);
}
