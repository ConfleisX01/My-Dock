import { calendarCommands, clipCommands, clockCommands, dockActions, productivityCommands } from "@/lib/palette/commands";
import { appResults, dockResult, quickResults, specialResults, type ResultAction, type SearchResult } from "@/lib/search/results";
import { useAppsStore } from "@/stores/apps.store";
import { useHueStore } from "@/stores/hue.store";
import { TOAST_ID, useToastStore } from "@/stores/toast.store";
import { useWidgetsStore } from "@/stores/widgets.store";

// El buscador sale en el dock o en la ventana del escritorio (encima de la barra de tareas, en el
// monitor principal). Allí, lo que solo puede hacer el dock (sus temporizadores, píldoras, avisos,
// la lista de apps fijadas…) se lo pide a él: le dice qué resultado y qué acción se eligieron y el
// dock los vuelve a calcular con lo suyo y los ejecuta (useTopBarRequests)

/** Lo que devuelve una acción que salió mal */
export const failed = (value: unknown) =>
    value === false || (typeof value === "object" && value !== null && "ok" in value && (value as { ok: unknown }).ok === false);

export const failureText = (result: SearchResult, action: ResultAction) => action.failure ?? `No se pudo ${action.label.toLowerCase()} «${result.title}»`;

/** El buscador ya se cerró: el aviso sale en la isla del dock */
export function showSearchFailure(message: string) {
    useToastStore.getState().show({
        id: `search-failed-${Date.now()}`,
        variant: "warning",
        title: "Buscador",
        source: "Buscador",
        message,
        receivedAt: Date.now(),
        origin: "local",
    });
    useWidgetsStore.getState().open(TOAST_ID);
}

/** Si la acción cambia algo que lleva el dock (en la ventana del escritorio no se puede hacer) */
export function needsDock(result: SearchResult, action: ResultAction) {
    return result.kind === "dock" || result.id === "expense:quick" || (result.kind === "app" && (action.id === "pin" || action.id === "unpin"));
}

/** Desde la ventana del escritorio: que lo haga el dock */
export function askDock(result: SearchResult, action: ResultAction, query: string) {
    window.dockApi?.topbar?.request({ type: "search-run", id: result.id, action: action.id, query });
}

/** Desde la ventana del escritorio: el aviso de que algo salió mal, en la isla del dock */
export function reportToDock(message: string) {
    window.dockApi?.topbar?.request({ type: "search-failed", message });
}

/** Lo del dock, como lo calcula el buscador al abrirse */
function dockSide(query: string): SearchResult[] {
    const hue = useHueStore.getState();
    return [
        ...[...dockActions(), ...productivityCommands(), ...calendarCommands(), ...clockCommands(), ...clipCommands()].map(dockResult),
        ...quickResults({ status: hue.status, power: hue.state?.power ?? null, brightness: hue.state?.brightness ?? null, name: hue.state?.name ?? null }),
        ...specialResults(query),
    ];
}

/** Una app (instalada o fijada), por su id del buscador */
async function appById(id: string): Promise<SearchResult | undefined> {
    const listed = await window.dockApi?.listApps().catch(() => null);
    const installed = listed?.ok ? listed.apps : [];
    const wanted = id.toLowerCase();
    return appResults(installed, useAppsStore.getState().pinned).find((r) => r.id.toLowerCase() === wanted);
}

/** En el dock: lo que eligió el buscador de la ventana del escritorio */
export async function runFromDesk(id: string, actionId: string, query: string) {
    const result = dockSide(query).find((r) => r.id === id) ?? (id.startsWith("app:") ? await appById(id) : undefined);
    const action = result?.actions().find((a) => a.id === actionId);
    if (!result || !action) {
        showSearchFailure("Eso ya no está en el dock");
        return;
    }
    try {
        if (failed(await action.run())) showSearchFailure(failureText(result, action));
    } catch {
        showSearchFailure(failureText(result, action));
    }
}
