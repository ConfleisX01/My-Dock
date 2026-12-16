/**
 * Elementos que cambian su `style` en cada fotograma sin mover ninguna zona de clic ni isla (la
 * barra de progreso de un aviso, el icono que crece con la lupa): los observadores de las islas
 * (useIslandBounds y las zonas de clic de tauri-bridge) no se despiertan por ellos. Quitarlos o
 * añadirlos sí cuenta.
 */
export const OBSERVE_SKIP = { "data-observe-skip": "" } as const;

const SKIP_ATTR = "data-observe-skip";

/** ¿Hay en estos cambios alguno que pueda mover una isla? */
export const movesIslands = (records: MutationRecord[]) =>
    records.some((r) => r.type !== "attributes" || !(r.target instanceof Element && r.target.hasAttribute(SKIP_ATTR)));
