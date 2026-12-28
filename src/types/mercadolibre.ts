/** Si el dock tiene tu sesión de Mercado Libre (src-tauri/src/mercadolibre.rs) */
export interface MlSession {
    connected: boolean;
}

/**
 * El mapa del repartidor en una tarjeta: de qué paquete ("test" en las pruebas), la página de su
 * compra si ya la tiene y su producto, para encontrarla en tu lista si no
 */
export interface PackageMap {
    id: string;
    product: string | null;
    url?: string | null;
}

/** Una compra de tu lista de Mercado Libre: su número, su página y lo que dice su tarjeta (renglones y nombres del producto) */
export interface MlPurchase {
    id: string;
    url: string;
    lines: string[];
    titles: string[];
}

/** Lo que se leyó de tu lista; `info`: qué había en la página (cuántos enlaces a compras), para cuando no sale ninguna */
export interface MlPurchases {
    purchases: MlPurchase[];
    info: string | null;
}

/** El mapa encontró la página de la compra de un paquete */
export interface MlLinked {
    id: string;
    url: string;
}

/**
 * Qué pasa con el mapa: lo busca en tu lista (searching) o en la página de la compra (loading), ya
 * se ve (map) o no salió: sin sesión (login), sin la compra (nopurchase), sin mapa en la página
 * (nomap), en otra página (away), tardó demasiado (timeout) o no se pudo abrir (error)
 */
export type MapState = "start" | "searching" | "loading" | "map" | "login" | "nopurchase" | "nomap" | "away" | "timeout" | "error";

/** Un aviso de Rust a la tarjeta: de su ventana (`label`) y de su mapa (`map`, el número que dio openMap) */
export interface MapEvent {
    label: string;
    map: number;
    state: MapState;
    /** En los que no salió: qué se encontró en la página (cuántos marcos y de qué sitios) */
    info: string | null;
}

/** El hueco del mapa en la tarjeta (getBoundingClientRect) */
export interface MapRect {
    x: number;
    y: number;
    width: number;
    height: number;
}
