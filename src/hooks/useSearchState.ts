import { useEffect, useState } from "react";
import type { SearchState } from "@/types/search";

/**
 * Ajustes y estado del índice del buscador (src-tauri/src/search.rs). null sin la app de
 * escritorio o mientras llega. El backend avisa de cada cambio: escaneo, ajustes, carpetas.
 */
export function useSearchState() {
    const [state, setState] = useState<SearchState | null>(null);

    useEffect(() => {
        const api = window.dockApi?.search;
        if (!api) return;
        let alive = true;
        void api
            .get()
            .then((s) => alive && setState(s))
            .catch(() => {});
        const off = api.onChange((s) => alive && setState(s));
        return () => {
            alive = false;
            off();
        };
    }, []);

    return [state, setState] as const;
}
