import { useEffect, useState } from "react";
import type { ShareState } from "@/types/share";

/**
 * Estado de las imágenes compartidas con el teléfono (src-tauri/src/share.rs), al día con lo que
 * llega mientras se mira. null hasta tenerlo (o fuera de Tauri)
 */
export function useShareState(): [ShareState | null, (state: ShareState) => void] {
    const api = window.dockApi?.share;
    const [state, setState] = useState<ShareState | null>(null);
    useEffect(() => {
        if (!api) return;
        let alive = true;
        void api
            .get()
            .then((next) => alive && next && setState(next))
            .catch(() => {});
        const off = api.onChange((next) => alive && setState(next));
        return () => {
            alive = false;
            off();
        };
    }, [api]);
    return [state, setState];
}
