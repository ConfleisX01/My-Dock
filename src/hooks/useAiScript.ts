import { useCallback, useEffect, useState } from "react";
import { fresher } from "@/lib/ai-script";
import type { AiScriptState } from "@/types/ai";

/**
 * El script de la IA local (src-tauri/src/ai_script.rs): su estado ahora y cada vez que cambia (lo
 * que escribe mientras corre, lo que contestó la IA, otro script elegido en Configuración). null
 * mientras carga, sin Tauri o con `enabled` en false. `apply` guarda lo que devuelve una orden
 * (run, pick…) sin volver atrás si Rust ya avisó de algo más nuevo
 */
export function useAiScript(enabled = true) {
    const [state, setState] = useState<AiScriptState | null>(null);
    const apply = useCallback((next: AiScriptState | null | undefined) => {
        if (next) setState((current) => fresher(current, next));
        return next ?? null;
    }, []);

    useEffect(() => {
        const api = window.dockApi?.aiScript;
        if (!api || !enabled) return;
        let alive = true;
        const off = api.onChange((next) => alive && apply(next));
        void api.get().then((next) => alive && apply(next), () => undefined);
        return () => {
            alive = false;
            off();
        };
    }, [enabled, apply]);

    return { state, apply };
}
