import { useEffect } from "react";
import { useMediaStore } from "@/stores/media.store";
import type { DockMediaState } from "@/types/media";

/** Sincroniza el estado multimedia del sistema (proceso principal) con el store. */
export function useMediaBridge() {
    useEffect(() => {
        const api = window.dockApi;
        if (!api) return;

        const apply = (state: DockMediaState | null) => useMediaStore.getState().setMedia(state);

        api.getMedia().then(apply).catch(() => { });

        return api.onMedia(apply);
    }, []);
}
