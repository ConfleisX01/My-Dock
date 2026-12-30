import type { MapState, MlSession, PackageMap } from "@/types/mercadolibre";
import type { PackageAlert } from "@/lib/packages";

// El mapa del repartidor en la tarjeta de «ya está cerca»: tu lista de compras de Mercado Libre, con
// tu sesión, la abre Rust encima del hueco del mapa (src-tauri/src/mercadolibre.rs) y deja ver solo
// el mapa del item de la compra; el hueco es src/alert/DeliveryMap.tsx. Aquí, si se puede usar y en
// qué tarjetas sale.

/** Con el mapa, la tarjeta dura al menos esto (lo que tarda en abrir tu compra y en verse el repartidor) */
export const MAP_MS = 30_000;

let connected = false;

/** Si el dock tiene tu sesión de Mercado Libre (lo sabe desde que arranca o inicias sesión) */
export const mapReady = () => connected;

/** Le pregunta a Rust (al arrancar y al abrir Configuración) */
export async function refreshSession(): Promise<MlSession | null> {
    const session = (await window.dockApi?.mercadolibre?.session().catch(() => null)) ?? null;
    if (session) connected = session.connected;
    return session;
}

/** Lo que avisó Rust (al iniciar o cerrar la sesión, o si Mercado Libre la cerró) */
export function noteSession(session: MlSession) {
    connected = session.connected;
}

/**
 * En qué tarjeta sale: «ya está cerca» de Mercado Libre (en tu puerta, solo la cámara), con la
 * página de su compra si el paquete ya la tiene (`url`) y, si no, los últimos 4 del número de su
 * compra (`order`, de su correo). Las de prueba van con "test" (la compra que pegaste en
 * Configuración, o la que trae el mapa en tu lista)
 */
export function mapFor(card: Pick<PackageAlert, "variant" | "pkg">, test: boolean, url: string | null = null, order: string | null = null): PackageMap | undefined {
    if (card.variant !== "near" || card.pkg.door || card.pkg.store !== "mercadolibre") return undefined;
    return test ? { id: "test", product: null, url: null, order: null } : { id: card.pkg.id, product: card.pkg.product, url, order };
}

/** Ya no hay mapa: no salió y su ventana se cerró */
export const mapFailed = (state: MapState) => state !== "start" && state !== "searching" && state !== "loading" && state !== "map";

/** Lo que dice el hueco del mapa (mientras carga, y por qué no salió en las de prueba) */
export const MAP_TEXT: Record<MapState, string> = {
    start: "Abriendo tu compra en Mercado Libre…",
    searching: "Buscando tu compra…",
    loading: "Buscando al repartidor…",
    map: "El mapa del repartidor",
    login: "Sin tu sesión de Mercado Libre: inicia sesión en Configuración › Paquetes",
    nopurchase: "No encontré esta compra (ni una con el mapa) en tu lista de Mercado Libre",
    nomap: "La página de la compra no muestra el mapa ahora (sale mientras el repartidor viene)",
    away: "Mercado Libre abrió otra página en lugar de tu compra",
    timeout: "Mercado Libre tardó demasiado en mostrar el mapa",
    error: "No se pudo abrir el mapa",
};
