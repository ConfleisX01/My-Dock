/**
 * Elementos que cambian su `style` en cada fotograma sin mover ninguna zona de clic ni isla (la
 * barra de progreso de un aviso, el icono que crece con la lupa): los observadores de las islas
 * (useIslandBounds y las zonas de clic de tauri-bridge) no se despiertan por ellos. Quitarlos o
 * añadirlos sí cuenta.
 */
export const OBSERVE_SKIP = { "data-observe-skip": "" } as const;

const SKIP_ATTR = "data-observe-skip";

// Luz del cristal (useGlassLight): cambia con el puntero sin mover nada
const GLASS_VARS = /--glass-[a-z]+:[^;]*;?\s*/g;
const withoutGlass = (style: string | null) => (style ?? "").replace(GLASS_VARS, "").trim();

/**
 * Opciones de los observadores: además de lo que se observa, el valor anterior de los atributos,
 * para saber si un cambio de `style` solo tocó la luz del cristal
 */
export const ISLAND_OBSERVER_OPTIONS: MutationObserverInit = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    // inert: los widgets tapados por una ventana dejan de recibir clics (sus zonas se quitan)
    attributeFilter: ["class", "style", "inert"],
};

function irrelevant(r: MutationRecord) {
    if (r.type !== "attributes" || !(r.target instanceof Element)) return false;
    if (r.target.hasAttribute(SKIP_ATTR)) return true;
    return r.attributeName === "style" && withoutGlass(r.oldValue) === withoutGlass(r.target.getAttribute("style"));
}

/** ¿Hay en estos cambios alguno que pueda mover una isla? */
export const movesIslands = (records: MutationRecord[]) => records.some((r) => !irrelevant(r));
