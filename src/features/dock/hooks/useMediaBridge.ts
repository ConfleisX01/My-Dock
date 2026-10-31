import { useEffect } from "react";
import { useDockStore } from "../store/dock.store";
import type { DockMediaState } from "../types";

export function useMediaBridge() {
    useEffect(() => {
        const api = window.dockApi;
        if (!api) return;

        const apply = (state: DockMediaState | null) => useDockStore.getState().setMedia(state);

        api.getMedia().then(apply).catch(() => { });

        return api.onMedia(apply);
    }, []);
}