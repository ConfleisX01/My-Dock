import { cleanProduct, parseShipping } from "@/lib/package-email";
import { isActive, sameProduct, type ListedPurchase, type TrackedPackage } from "@/lib/packages";
import { fold } from "@/lib/subscriptions";
import type { MlPurchase } from "@/types/mercadolibre";

// Tus compras de la lista de Mercado Libre: Rust la abre con tu sesión en una ventana que no se ve
// (src-tauri/src/mercadolibre.rs) y de cada item de la lista trae el número de la compra, su página
// (la del enlace de la foto), sus renglones, el nombre del producto si lo dice y si trae el mapa del
// repartidor. Aquí se leen como un aviso de la tienda, con el mismo lector que los correos
// (parseShipping), y applyListedPurchase (src/lib/packages.ts) decide de qué paquete es cada una:
// por el número (los últimos 4 vienen en sus correos) o por el producto. Cuándo se lee la lista:
// src/hooks/useMercadoLibreLinks.ts.

/** Entre dos lecturas automáticas de tu lista (con cada aviso de un paquete sin su compra) */
export const AUTO_GAP_MS = 10 * 60_000;
/** Un paquete cuya compra no salió en tu lista no se vuelve a buscar hasta esto */
export const RETRY_MS = 60 * 60_000;
/** Después de un aviso se espera esto: varios llegan juntos (el correo, el WhatsApp, el de la app) */
export const SETTLE_MS = 20_000;

/** Los botones y lo que no dice nada del envío ni del producto */
const BUTTON = /^(ver |volver a |comprar |calificar|opinar|agregar|ayuda|devolver|cancelar compra|tengo un problema|contactar|enviar (un )?mensaje|mensajes?$|mas opciones|opciones$|vendido por|vendedor)/;
/** Lo que dice el estado del envío: el «asunto» del aviso */
const STATUS_LINE = /^(entregad|llega|llegara|llego|lo recibes|recibiras|en camino|en reparto|enviad|en preparacion|preparando|cancelad|devuelt|en devolucion|no pudimos|retras|demorad|ya (casi )?llega|esta (cerca|llegando|en camino)|el repartidor|tu (paquete|compra)|para recoger|listo para)/;
/** «1 unidad», «$ 299», «Paquete de 2 productos», una fecha suelta («Compraste el 18 de diciembre») */
const NOT_PRODUCT = /^(\d+ (unidad|unidades|u|productos?|articulos?)\b|cantidad|paquete de \d)|\b\d{1,2} de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/;

/** El producto de una tarjeta: el nombre de su foto o de su enlace; si no, su renglón más largo que no es el estado, un botón ni una fecha */
function productOf(p: MlPurchase): string | null {
    for (const title of p.titles) {
        const name = cleanProduct(title);
        if (name && !STATUS_LINE.test(fold(name)) && !BUTTON.test(fold(name))) return name;
    }
    const rest = p.lines.filter((line) => {
        const f = fold(line);
        return !line.startsWith("$") && f.split(" ").length >= 2 && !STATUS_LINE.test(f) && !BUTTON.test(f) && !NOT_PRODUCT.test(f);
    });
    const longest = rest.sort((a, b) => b.length - a.length)[0];
    return longest ? cleanProduct(longest) : null;
}

/**
 * Lo que dice una compra de la lista, como un aviso de la tienda: el renglón del estado de asunto y
 * los demás después, con el producto como lo manda el script de los correos («Producto: …»).
 * `event` es null si no dice nada que se entienda (la compra sirve igual para enlazar su paquete).
 */
export function readPurchase(p: MlPurchase, at: number): ListedPurchase {
    const product = productOf(p);
    const lines = p.lines.filter((line) => !BUTTON.test(fold(line)) && !(product && sameProduct(line, product)));
    const subject = lines.find((line) => STATUS_LINE.test(fold(line))) ?? lines[0] ?? "";
    const text = [...lines.filter((line) => line !== subject), product ? `Producto: ${product}` : null].filter(Boolean).join(" · ");
    const event = subject ? parseShipping({ subject: subject.slice(0, 120), text, at, chat: true }) : null;
    return { id: p.id, url: p.url, product: product ?? event?.product ?? null, event, map: p.map === true };
}

/** Sigue en camino: lo dice su item, o trae el mapa del repartidor (las que ya terminaron van después: una vieja del mismo producto no se queda con su paquete) */
export const stillGoing = (p: ListedPurchase) => (p.event !== null ? isActive({ status: p.event.status, problem: p.event.problem }) : p.map);

/** Los de Mercado Libre en camino que todavía no tienen su compra, con algo con qué encontrarla (el producto o los últimos 4 de su número) y que no se buscaron hace poco */
export const unlinked = (list: TrackedPackage[], now: number) =>
    list.filter((p) => p.store === "mercadolibre" && !p.url && !p.archived && isActive(p) && (p.product !== null || (p.orders?.length ?? 0) > 0) && now - (p.linkTriedAt ?? 0) > RETRY_MS);
