import { useEffect } from "react";
import { openPlace, presentAiNotification } from "@/lib/ai-notifications";
import type { AiAlertAction } from "@/types/ai";

/**
 * En el dock: los avisos que manda la IA local (POST /api/notify). Pasan por los filtros de
 * Configuración › Avisos de IA, salen en la tarjeta del monitor del dock y la respuesta le dice a
 * la IA si se vieron (y si no, por qué). El botón de la tarjeta abre lo que dijo la IA
 */
export function useAiNotifications() {
    useEffect(() => {
        const api = window.dockApi?.aiApi;
        const off = api?.onNotification((notification) => {
            const result = presentAiNotification(notification);
            if (typeof notification.request === "number") api.notifyResult(notification.request, result);
        });
        const offAction = window.dockApi?.alert?.onAction((action) => {
            if (action?.type !== "ai") return;
            const { action: what, open } = action as AiAlertAction;
            if (what === "open" && open) openPlace(open);
        });
        return () => {
            off?.();
            offAction?.();
        };
    }, []);
}
