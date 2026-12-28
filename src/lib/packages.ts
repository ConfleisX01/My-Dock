import { addDays, daysBetween, fold, isoDate, shortDate } from "@/lib/subscriptions";
import { storeHome, type DeliveryWindow, type PackageEvent, type PackageProblem, type PackageStatus, type PackageStore, type ShippingUpdate } from "@/lib/package-email";
import type { ChatEvent } from "@/lib/package-chat";
import type { CameraView } from "@/types/camera";
import type { PackageMap } from "@/types/mercadolibre";

// Tus paquetes: lo que se sabe de cada compra (juntando sus correos) y qué tarjeta toca mostrar
// (sin React ni stores, para poder probarlo a mano). Los correos se leen en src/lib/package-email.ts,
// el estado vive en src/stores/packages.store.ts, el planificador en src/hooks/usePackageAlerts.ts
// y las tarjetas en src/alert/PackageCard.tsx

export interface TrackedPackage {
    id: string;
    store: PackageStore;
    storeName: string;
    domain: string;
    /** Las claves de pedido (resúmenes) de sus correos */
    keys: string[];
    product: string | null;
    items: number | null;
    status: PackageStatus;
    problem: PackageProblem | null;
    reason: string | null;
    eta: string | null;
    etaFrom: string | null;
    window: DeliveryWindow | null;
    carrier: string | null;
    tracking: string | null;
    receivedBy: string | null;
    stops: number | null;
    minutes: number | null;
    /** Ya está cerca (con paradas, minutos o solo «el repartidor está cerca»). Los de antes no lo tienen */
    near?: boolean;
    /** El repartidor ya está en tu puerta (un WhatsApp: «¡Llegué! Estamos en la puerta») */
    door?: boolean;
    /** La palabra clave para recibirlo («LIMA»): hasta que se entrega */
    deliveryKey?: string | null;
    attended: boolean;
    pickup: string | null;
    createdAt: number;
    /** La hora del último correo que cambió algo */
    updatedAt: number;
    deliveredAt: number | null;
    /** El estado que ya salió en una tarjeta (o que se dio por visto) */
    announced: string | null;
    /** El día en que ya salió su «llega hoy» */
    morning: string | null;
    /** Las paradas que dijo la última tarjeta de «ya está cerca» */
    shownStops: number | null;
    /** «Recordar mañana»: cuándo vuelve a salir */
    snoozedUntil: number | null;
    /** Ya pasó (entregado hace días, cancelado…): no sale en la lista ni en la píldora */
    archived: boolean;
    /** La página de su compra en la tienda (de tu lista de Mercado Libre: la de su envío, con el mapa). Solo en este equipo */
    url?: string;
    /** La última vez que se buscó su compra en tu lista (src/lib/ml-purchases.ts): no se busca a cada rato */
    linkTriedAt?: number;
}

export interface PackageSettings {
    enabled: boolean;
    /** A qué hora sale el «llega hoy» del día de la entrega (0-23) */
    hour: number;
    durationMs: number;
    /** Una sola tarjeta cuando hay dos o más avisos a la vez */
    summary: boolean;
    /** Con No molestar (el modo juego lo activa): «llega hoy» y «ya está cerca» salen igual */
    todayInDnd: boolean;
    /** También al comprar (si no, desde que se envía) */
    onOrder: boolean;
    /** Los WhatsApp de Mercado Libre, Amazon y las paqueterías también cambian el estado */
    whatsapp: boolean;
    /** Los avisos de la app de Mercado Libre del teléfono también (los push) */
    push: boolean;
    /** La cámara de la entrada en «ya está cerca» y «en tu puerta», si tiene sus datos (src/lib/camera.ts) */
    camera: boolean;
    /** El mapa del repartidor en «ya está cerca» de Mercado Libre, con tu sesión (src/lib/delivery-map.ts) */
    map: boolean;
    /** Con tu sesión de Mercado Libre: un paquete de la tienda sin su compra la busca en tu lista (src/lib/ml-purchases.ts) */
    link: boolean;
}

export type PackageVariant = "transit" | "today" | "near" | "delivered" | "problem" | "summary";

/** Lo que necesita la tarjeta de un paquete (va por la ventana del centro, como la del banco) */
export type PackageCardData = Pick<
    TrackedPackage,
    "id" | "store" | "storeName" | "domain" | "product" | "items" | "status" | "problem" | "reason" | "eta" | "etaFrom" | "window" | "carrier" | "tracking" | "receivedBy" | "stops" | "minutes" | "near" | "door" | "deliveryKey" | "attended" | "pickup" | "updatedAt"
>;

export interface PackageAlert {
    type: "package";
    variant: PackageVariant;
    /** El paquete (summary: el primero); en summary, los que van en camino en `list` */
    pkg: PackageCardData;
    list?: PackageCardData[];
    /** En summary: cuántos hay en total (la lista va recortada a SUMMARY_MAX) */
    counts?: { active: number; today: number; total: number };
    /** Cuándo se pidió (la tarjeta calcula «hoy», «mañana» respecto a esto) */
    at: number;
    durationMs: number;
    /** Con botones (los problemas: «Ver detalles» y «Recordar mañana») */
    interactive: boolean;
    /** Al terminar, se guarda en el dock: se recoge hacia arriba en una píldora con el producto y el día */
    tuck?: boolean;
    /** Las paradas de la tarjeta anterior: el número cambia al entrar («3» → «2») */
    previousStops?: number;
    /** Cuándo vuelve con «Recordar mañana» («Mañana, 9:00 a. m.») */
    snoozeLabel?: string;
    /** Con la cámara de la entrada: en «ya está cerca» o, más grande, «en tu puerta» (src/alert/CameraView.tsx) */
    camera?: CameraView;
    /** Con el mapa del repartidor, arriba de «ya está cerca» (src/alert/DeliveryMap.tsx) */
    map?: PackageMap;
    test?: boolean;
}

/** Lo que responde la tarjeta al pulsar un botón */
export interface PackageAction {
    type: "package";
    action: "details" | "snooze" | "dismiss";
    id: string;
}

export const PACKAGE_MAX = 80;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Solo los correos de las últimas 12 horas salen en una tarjeta (importar el historial no las muestra todas) */
export const FRESH_MS = 12 * HOUR;

export function cardData(p: TrackedPackage): PackageCardData {
    const { id, store, storeName, domain, product, items, status, problem, reason, eta, etaFrom, window, carrier, tracking, receivedBy, stops, minutes, near, door, deliveryKey, attended, pickup, updatedAt } = p;
    return { id, store, storeName, domain, product, items, status, problem, reason, eta, etaFrom, window, carrier, tracking, receivedBy, stops, minutes, near: near === true, door: door === true, deliveryKey: deliveryKey ?? null, attended, pickup, updatedAt };
}

/** En camino: comprado, enviado, en reparto o con un problema que todavía tiene arreglo (las de las tarjetas no llevan `archived`) */
export const isActive = (p: Pick<TrackedPackage, "status" | "problem"> & { archived?: boolean }) =>
    !p.archived && (p.status === "ordered" || p.status === "shipped" || p.status === "out" || (p.status === "problem" && p.problem !== "returned"));

/** «Audífonos inalámbricos con…» ↔ «Audífonos Inalámbricos Con Cancelación De Ruido» */
export function sameProduct(a: string, b: string) {
    const x = fold(a), y = fold(b);
    if (x.length < 3 || y.length < 3) return false;
    if (x === y || x.startsWith(y) || y.startsWith(x)) return true;
    const head = (s: string) => s.split(" ").slice(0, 3).join(" ");
    return head(x).length >= 10 && head(x) === head(y);
}

// --- Juntar los correos de un pedido --------------------------------------------------------------

const RANK: Record<PackageStatus, number> = { ordered: 0, shipped: 1, problem: 1, out: 2, delivered: 3, canceled: 3 };
const finished = (p: TrackedPackage) => p.status === "delivered" || p.status === "canceled";

function findPackage(list: TrackedPackage[], e: PackageEvent): TrackedPackage | undefined {
    const same = list.filter((p) => p.store === e.store);
    if (e.key) {
        const byKey = same.find((p) => p.keys.includes(e.key!));
        if (byKey) return byKey;
    }
    if (e.tracking) {
        const byTracking = same.find((p) => p.tracking === e.tracking && Math.abs(p.updatedAt - e.at) < 60 * DAY);
        if (byTracking) return byTracking;
    }
    if (e.product) {
        const candidates = same.filter((p) => {
            if (!p.product || !sameProduct(p.product, e.product!) || Math.abs(p.updatedAt - e.at) > 45 * DAY) return false;
            // Una compra nueva con otro número de pedido es otro paquete (aunque sea el mismo producto)
            if (e.status === "ordered" && e.key && p.keys.length > 0 && !p.keys.includes(e.key)) return false;
            // Otra compra del mismo producto: un pedido distinto, o uno que empieza cuando el otro ya terminó
            if (finished(p) || p.archived) {
                if (e.key && p.keys.length > 0) return false;
                if (RANK[e.status] < RANK[p.status] && e.at > p.updatedAt) return false;
            }
            return true;
        });
        const best = candidates.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.updatedAt - a.updatedAt)[0];
        if (best) return best;
    }
    // Sin nada con qué reconocerlo: si solo hay uno en camino de esa tienda, es ese
    if (!e.key && !e.product && !e.tracking) {
        const active = same.filter(isActive);
        if (active.length === 1) return active[0];
    }
    return undefined;
}

function fromEvent(e: PackageEvent): TrackedPackage {
    return {
        id: crypto.randomUUID(),
        store: e.store,
        storeName: e.storeName,
        domain: e.domain,
        keys: e.key ? [e.key] : [],
        product: e.product,
        items: e.items,
        status: e.status,
        problem: e.problem,
        reason: e.reason,
        eta: e.eta,
        etaFrom: e.etaFrom,
        window: e.window,
        carrier: e.carrier,
        tracking: e.tracking,
        receivedBy: e.receivedBy,
        stops: e.stops,
        minutes: e.minutes,
        near: e.near,
        door: e.door,
        deliveryKey: e.deliveryKey,
        attended: e.attended,
        pickup: e.pickup,
        createdAt: e.at,
        updatedAt: e.at,
        deliveredAt: e.status === "delivered" ? e.at : null,
        announced: null,
        morning: null,
        shownStops: null,
        snoozedUntil: null,
        archived: false,
    };
}

function merge(p: TrackedPackage, e: PackageEvent): TrackedPackage {
    // Lo que falte sale de cualquier correo, aunque sea de antes
    const next: TrackedPackage = {
        ...p,
        product: p.product && (!e.product || p.product.length >= e.product.length || !sameProduct(p.product, e.product)) ? p.product : e.product,
        items: p.items ?? e.items,
        carrier: p.carrier ?? e.carrier,
        tracking: p.tracking ?? e.tracking,
        keys: e.key && !p.keys.includes(e.key) ? [...p.keys, e.key].slice(-4) : p.keys,
        // La clave para recibirlo, aunque venga en un mensaje de antes (no después de entregado)
        deliveryKey: p.deliveryKey ?? (finished(p) ? null : e.deliveryKey),
    };
    // Un correo atrasado no cambia el estado (ni «desentrega» un paquete)
    if (e.at < p.updatedAt || (finished(p) && RANK[e.status] < RANK[p.status])) return next;

    const problem = e.status === "problem";
    // El mismo reparto: un «llega hoy» después de «a 3 paradas» no lo aleja
    const sameRun = e.status === "out" && p.status === "out" && p.eta === e.eta && !e.pickup;
    const merged: TrackedPackage = {
        ...next,
        status: e.status,
        problem: problem ? e.problem : null,
        reason: problem || e.status === "canceled" ? e.reason : null,
        // Un problema cambia la fecha (o la deja sin ella); lo demás, si no dice otra, deja la de antes
        eta: problem ? e.eta : e.eta ?? p.eta,
        etaFrom: problem || e.eta ? e.etaFrom : p.etaFrom,
        window: e.window ?? (e.status === "out" && p.status === "out" && p.eta === e.eta ? p.window : null),
        carrier: e.carrier ?? next.carrier,
        tracking: e.tracking ?? next.tracking,
        receivedBy: e.status === "delivered" ? e.receivedBy : null,
        stops: e.status === "out" ? e.stops ?? (sameRun && !e.near ? p.stops : null) : null,
        minutes: e.status === "out" ? e.minutes : null,
        near: e.status === "out" && (e.near || (sameRun && p.near === true)),
        door: e.status === "out" && (e.door || (sameRun && p.door === true)),
        // Sirve hasta que se entrega (un mensaje sin ella no la borra)
        deliveryKey: e.status === "delivered" || e.status === "canceled" ? null : e.deliveryKey ?? next.deliveryKey ?? null,
        attended: e.status !== "delivered" && (e.attended || (p.attended && p.status !== "ordered")),
        pickup: e.status === "out" ? e.pickup ?? (p.status === "out" ? p.pickup : null) : null,
        updatedAt: e.at,
        // Un segundo «entregado» (el WhatsApp después del correo) no cambia cuándo se entregó
        deliveredAt: e.status === "delivered" ? (p.status === "delivered" ? p.deliveredAt ?? e.at : e.at) : null,
        snoozedUntil: null,
        archived: false,
    };
    // «Recordar mañana» sigue mientras no pase nada nuevo (el mismo aviso otra vez no lo cancela)
    return stateKey(merged) === stateKey(p) ? { ...merged, snoozedUntil: p.snoozedUntil } : merged;
}

/** La lista con el correo aplicado: cambia su paquete o crea uno. Aplicarlo dos veces no cambia nada */
export function applyPackageEvent(list: TrackedPackage[], e: PackageEvent): TrackedPackage[] {
    const found = findPackage(list, e);
    if (!found) return [fromEvent(e), ...list].slice(0, PACKAGE_MAX);
    const merged = merge(found, e);
    return list.map((p) => (p.id === found.id ? merged : p));
}

// --- Los mensajes de WhatsApp ------------------------------------------------------------------------

/** «Estafeta» ↔ «Estafeta Mexicana» */
const sameCarrier = (a: string | null, b: string | null) => {
    const x = fold(a ?? ""), y = fold(b ?? "");
    return x.length > 1 && y.length > 1 && (x.startsWith(y) || y.startsWith(x));
};

/** Qué tan bien le queda un mensaje a un paquete (0: no le queda) */
function chatFit(p: TrackedPackage, e: ChatEvent): number {
    // Ya terminó: solo lo mismo otra vez («Entregamos tu paquete» por WhatsApp después del correo) o un mensaje de antes
    if (finished(p) || (p.status === "problem" && p.problem === "returned")) {
        return Math.abs(e.at - p.updatedAt) < 12 * HOUR && (e.status === p.status || e.at <= p.updatedAt) ? 3 : 0;
    }
    if (!isActive(p)) return 0;
    switch (e.status) {
        case "ordered":
            return p.status === "ordered" ? 1 : 0;
        case "shipped":
        case "canceled":
            return p.status === "ordered" || p.status === "shipped" ? 2 : p.status === "problem" ? 1 : 0;
        default: {
            // En reparto, entregado o un problema: el que va en reparto, el que debía llegar ya o el que llega estos días
            const soonest = p.etaFrom ?? p.eta;
            if (p.status === "out") return 3;
            if (p.status === "problem" || (soonest !== null && soonest <= e.receivedOn)) return 2;
            return soonest === null || soonest <= addDays(e.receivedOn, 2) ? 1 : 0;
        }
    }
}

/** El que mejor le queda; ninguno si hay dos igual de buenos (mejor no tocar el que no es) */
function bestFit(candidates: TrackedPackage[], e: ChatEvent): TrackedPackage | null {
    let best: TrackedPackage[] = [];
    let score = 0;
    for (const p of candidates) {
        const s = chatFit(p, e);
        if (s > score) [best, score] = [[p], s];
        else if (s > 0 && s === score) best.push(p);
    }
    return best.length === 1 ? best[0] : null;
}

function findForChat(list: TrackedPackage[], e: ChatEvent): TrackedPackage | null {
    // Los de la tienda del chat (de una paquetería: de cualquiera)
    const pool = list.filter((p) => !p.archived && (e.store === null || p.store === e.store) && Math.abs(e.at - p.updatedAt) < 60 * DAY);
    // La guía: la del texto o los últimos 4 de algún número largo (las paqueterías la mandan entera)
    const codes = [e.tracking, ...e.codes].filter((c): c is string => !!c);
    const byTracking = pool.filter((p) => p.tracking !== null && codes.includes(p.tracking));
    if (byTracking.length === 1) return byTracking[0];
    // El producto; si no es de ninguno, puede ser de uno que todavía no tiene nombre
    let candidates = pool;
    if (e.product) {
        const byProduct = pool.filter((p) => p.product !== null && sameProduct(p.product, e.product!));
        if (byProduct.length > 0) return bestFit(byProduct, e);
        candidates = pool.filter((p) => p.product === null);
    }
    // Una paquetería entrega de cualquier tienda: solo los que van con ella
    if (e.store === null) candidates = candidates.filter((p) => sameCarrier(p.carrier, e.chatCarrier));
    return bestFit(candidates, e);
}

/**
 * El respaldo de los correos: un WhatsApp de la tienda sobre un envío que no conoces crea su paquete
 * con lo que dice (el producto, cortado, el estado, la hora, la clave). Solo de Mercado Libre o
 * Amazon (una paquetería no dice de qué tienda es), con el producto y de algo que sigue en camino.
 * Si puede ser de uno que ya tienes (el mismo producto, o uno de esa tienda todavía sin nombre), no
 * crea nada: mejor no duplicarlo. Cuando llegue el correo, se junta con él por el producto.
 */
function newFromChat(list: TrackedPackage[], e: ChatEvent): TrackedPackage | null {
    const product = e.product;
    if (!e.store || !product || !isActive({ status: e.status, problem: e.problem })) return null;
    const mine = list.filter((p) => !p.archived && p.store === e.store && Math.abs(e.at - p.updatedAt) < 60 * DAY);
    if (mine.some((p) => (p.product !== null ? sameProduct(p.product, product) : isActive(p)))) return null;
    const home = storeHome(e.store);
    return fromEvent({ ...e, store: e.store, storeName: home.name, domain: home.domain, key: null, carrier: e.carrier ?? e.chatCarrier });
}

/**
 * Un WhatsApp de la tienda o de la paquetería (src/lib/package-chat.ts) cambia el paquete al que le
 * toca: el de la guía, el del producto o, si no dice ninguno, el único que le queda (el que va en
 * reparto, el que llega estos días…). Si dos le quedan igual, no toca ninguno. Si no es de ninguno,
 * puede crearlo (newFromChat). null si no se aplicó.
 */
export function applyChatEvent(list: TrackedPackage[], e: ChatEvent): { list: TrackedPackage[]; id: string } | null {
    const found = findForChat(list, e);
    if (!found) {
        const created = newFromChat(list, e);
        return created ? { list: [created, ...list].slice(0, PACKAGE_MAX), id: created.id } : null;
    }
    const event: PackageEvent = {
        ...e,
        store: found.store,
        storeName: found.storeName,
        domain: found.domain,
        key: null,
        // La paquetería del chat, si el correo no la dijo
        carrier: e.carrier ?? (found.carrier ? null : e.chatCarrier),
    };
    const merged = merge(found, event);
    return { list: list.map((p) => (p.id === found.id ? merged : p)), id: found.id };
}

// --- Tu lista de compras de Mercado Libre ----------------------------------------------------------

/** El número de la compra en su página (…/my-purchases/2000000000000001/status); la lista no tiene */
export const purchaseIdOf = (url: string | null | undefined) => url?.match(/\/(?:my-purchases|my_purchases|purchases)\/(\d{6,24})(?=[/?#]|$)/i)?.[1] ?? null;

/** Una compra de tu lista (src/lib/ml-purchases.ts): su número, su página, el producto y lo que dice su tarjeta (null si no se entendió) */
export interface ListedPurchase {
    id: string;
    url: string;
    product: string | null;
    event: ShippingUpdate | null;
}

/** Qué le pasó a tus paquetes con una compra de la lista: tomó su página (y el nombre completo), cambió de estado o es nuevo */
export type ListedChange = "linked" | "updated" | "created";

/** Lo que trajo la lista ya se ve en ella: sin tarjeta (ni el «llega hoy» de la mañana) */
function quiet(p: TrackedPackage, at: number): TrackedPackage {
    const today = isoDate(new Date(at));
    return { ...p, announced: stateKey(p), shownStops: p.stops, morning: p.status === "out" || p.eta === today ? today : p.morning };
}

/**
 * Una compra de tu lista de Mercado Libre: su paquete (el de esa compra o, si ninguno la tiene, el
 * del producto) guarda su página y el nombre completo (el de un aviso de la app viene cortado). Con
 * `sync` (el botón de Configuración), también lo que dice la lista, sin ir para atrás (un «en
 * camino» no le quita el «llega hoy» de un WhatsApp; un problema o una entrega, sí), y si sigue en
 * camino y no es de ninguno, lo crea. Nada de esto saca tarjeta: se ve en la lista.
 */
export function applyListedPurchase(list: TrackedPackage[], purchase: ListedPurchase, at: number, sync: boolean): { list: TrackedPackage[]; change: ListedChange | null } {
    const { id, url, product, event } = purchase;
    const going = event !== null && isActive({ status: event.status, problem: event.problem });
    const mine = list.filter((p) => p.store === "mercadolibre");
    let found = mine.find((p) => purchaseIdOf(p.url) === id);
    if (!found && product) {
        const candidates = mine.filter((p) => {
            // Uno con otra compra es otro pedido (aunque sea el mismo producto)
            if (p.url || !p.product || !sameProduct(p.product, product) || Math.abs(at - p.updatedAt) > 60 * DAY) return false;
            // Ya terminó y la de la lista sigue en camino: es otra compra del mismo producto
            return !((finished(p) || p.archived) && going);
        });
        found = candidates.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.updatedAt - a.updatedAt)[0];
    }

    if (!found) {
        if (!sync || !event || !product || !going) return { list, change: null };
        // Uno de la tienda todavía sin nombre puede ser este: mejor no duplicarlo (como newFromChat)
        if (mine.some((p) => !p.archived && !p.url && p.product === null && isActive(p))) return { list, change: null };
        const home = storeHome("mercadolibre");
        const created = fromEvent({ ...event, product, store: "mercadolibre", storeName: home.name, domain: home.domain, key: null });
        return { list: [quiet({ ...created, url }, at), ...list].slice(0, PACKAGE_MAX), change: "created" };
    }

    const pkg = found;
    const fuller = product && pkg.product && sameProduct(pkg.product, product) && product.length > pkg.product.length ? product : (pkg.product ?? product);
    const linked: TrackedPackage = { ...pkg, url: pkg.url ?? url, product: fuller };
    let next = linked;
    let change: ListedChange | null = linked.url !== pkg.url || linked.product !== pkg.product ? "linked" : null;
    // Uno que ya se entregó (o se canceló) y la lista dice lo mismo: nada nuevo (su día no cambia)
    const forward = event !== null && !(finished(pkg) && event.status === pkg.status) && (event.status === "problem" || event.status === "canceled" || RANK[event.status] >= RANK[pkg.status]);
    if (sync && event && forward) {
        const merged = merge(linked, { ...event, product: null, store: "mercadolibre", storeName: pkg.storeName, domain: pkg.domain, key: null });
        if (stateKey(merged) !== stateKey(pkg)) {
            next = quiet(merged, at);
            change = "updated";
        }
    }
    return change ? { list: list.map((p) => (p.id === pkg.id ? next : p)), change } : { list, change: null };
}

// --- Qué tarjeta toca ---------------------------------------------------------------------------------

/** El estado que se anuncia: si cambia (o cambian la fecha, las paradas…), toca otra tarjeta */
export const stateKey = (p: TrackedPackage) => [p.status, p.problem ?? "", p.eta ?? "", p.door ? "door" : p.stops ?? (p.near ? "near" : ""), p.pickup ? "pickup" : ""].join(":");

export function variantOf(p: Pick<TrackedPackage, "status" | "stops" | "near">): Exclude<PackageVariant, "summary"> {
    switch (p.status) {
        case "ordered":
        case "shipped":
            return "transit";
        case "out":
            return p.stops !== null || p.near ? "near" : "today";
        case "delivered":
            return "delivered";
        default:
            return "problem";
    }
}

/** Ya no hace falta en la lista ni en la píldora */
function stale(p: TrackedPackage, today: string, now: number): boolean {
    const age = now - p.updatedAt;
    if (p.status === "delivered") return now - (p.deliveredAt ?? p.updatedAt) > 3 * DAY;
    if (p.status === "canceled") return age > DAY;
    if (p.status === "problem" && p.problem === "returned") return age > 3 * DAY;
    if (p.status === "ordered") return age > 21 * DAY;
    // Debía llegar hace más de una semana y no se supo más: seguramente llegó sin correo
    return (p.eta !== null && daysBetween(p.eta, today) > 7 && age > 10 * DAY) || age > 45 * DAY;
}

export interface PackagePlan {
    /** Las tarjetas a mostrar, en orden */
    show: Omit<PackageAlert, "at" | "durationMs">[];
    /** Los paquetes cambiados (avisos marcados, archivados) */
    updates: TrackedPackage[];
    /** Los que ya se pueden olvidar */
    remove: string[];
}

const hasDay = (v: PackageVariant) => v === "transit" || v === "today" || v === "near";
/** Las filas que caben en el resumen (la tarjeta viaja a Rust, que no acepta más de 8 KB) */
export const SUMMARY_MAX = 12;

/**
 * Qué toca avisar ahora: cada estado nuevo (si el correo es de las últimas 12 horas) y, el día de
 * la entrega, el «llega hoy» a la hora de avisar. Varios a la vez van en una sola tarjeta (los
 * problemas, aparte). Con No molestar esperan, salvo «llega hoy» y «ya está cerca» si así se eligió.
 */
export function planPackages(list: TrackedPackage[], settings: PackageSettings, now: Date, opts: { dnd: boolean }): PackagePlan {
    const today = isoDate(now);
    const t = now.getTime();
    const minute = now.getHours() * 60 + now.getMinutes();
    const changed = new Map<string, TrackedPackage>();
    const get = (p: TrackedPackage) => changed.get(p.id) ?? p;
    const update = (p: TrackedPackage, patch: Partial<TrackedPackage>) => changed.set(p.id, { ...get(p), ...patch });
    const remove: string[] = [];
    const waits = (v: PackageVariant) => opts.dnd && !((v === "today" || v === "near") && settings.todayInDnd);

    const due: { pkg: TrackedPackage; variant: Exclude<PackageVariant, "summary">; previousStops?: number }[] = [];
    for (const original of list) {
        if (original.archived) {
            if (t - original.updatedAt > 30 * DAY) remove.push(original.id);
            continue;
        }
        if (stale(original, today, t)) {
            update(original, { archived: true });
            continue;
        }
        const p = get(original);
        const key = stateKey(p);

        // Un estado nuevo
        if (p.announced !== key) {
            const variant = variantOf(p);
            const fresh = t - p.updatedAt <= FRESH_MS && p.updatedAt - t <= 10 * 60_000;
            if (!settings.enabled || !fresh || (p.status === "ordered" && !settings.onOrder)) {
                update(p, { announced: key, shownStops: p.stops });
                continue;
            }
            if (waits(variant)) continue;
            due.push({ pkg: p, variant, previousStops: variant === "near" && p.shownStops !== null && p.shownStops !== p.stops ? p.shownStops : undefined });
            update(p, { announced: key, shownStops: p.stops, ...(variant === "today" || variant === "near" ? { morning: today } : null) });
            continue;
        }
        if (!settings.enabled) continue;

        // «Recordar mañana»: lo que toque ese día (si llega hoy, el «llega hoy»)
        if (p.snoozedUntil !== null && t >= p.snoozedUntil) {
            if (!isActive(p)) {
                update(p, { snoozedUntil: null });
                continue;
            }
            const variant = p.eta === today ? "today" : variantOf(p);
            if (waits(variant)) continue;
            due.push({ pkg: p, variant });
            update(p, { snoozedUntil: null, ...(variant === "today" ? { morning: today } : null) });
            continue;
        }

        // El día de la entrega, a la hora de avisar (hasta las 8 de la noche)
        if (p.eta === today && p.morning !== today && isActive(p) && minute >= settings.hour * 60 && minute < 20 * 60) {
            if (waits("today")) continue;
            due.push({ pkg: p, variant: "today" });
            update(p, { morning: today });
        }
    }

    const show: PackagePlan["show"] = [];
    const card = (d: (typeof due)[number]): PackagePlan["show"][number] => ({
        type: "package",
        variant: d.variant,
        pkg: cardData(get(d.pkg)),
        interactive: d.variant === "problem",
        tuck: hasDay(d.variant) && isActive(get(d.pkg)) && !!get(d.pkg).eta,
        ...(d.previousStops !== undefined ? { previousStops: d.previousStops } : null),
    });
    const problems = due.filter((d) => d.variant === "problem");
    const others = due.filter((d) => d.variant !== "problem");
    // Los problemas primero: piden algo de ti
    for (const d of problems) show.push(card(d));
    if (settings.summary && others.length >= 2) {
        const all = summaryList(list.map(get), t);
        const active = all.filter(isActive);
        const counts = { active: active.length, today: active.filter((p) => p.status === "out" || p.eta === today).length, total: all.length };
        show.push({ type: "package", variant: "summary", pkg: cardData(get(others[0].pkg)), list: all.slice(0, SUMMARY_MAX), counts, interactive: false });
    } else {
        for (const d of others) show.push(card(d));
    }

    return { show, updates: [...changed.values()], remove };
}

/** Lo que va en el resumen y en la píldora: los que van en camino (y los entregados hoy), el más próximo primero */
export function summaryList(list: TrackedPackage[], now: number): PackageCardData[] {
    const today = isoDate(new Date(now));
    const deliveredToday = (p: TrackedPackage) => p.status === "delivered" && !p.archived && p.deliveredAt !== null && isoDate(new Date(p.deliveredAt)) === today;
    const order = (p: TrackedPackage) => (p.status === "out" ? 0 : p.eta === today ? 1 : p.status === "delivered" ? 3 : 2);
    return list
        .filter((p) => isActive(p) || deliveredToday(p))
        .sort((a, b) => order(a) - order(b) || (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || b.updatedAt - a.updatedAt)
        .map(cardData);
}

/** «Recordar mañana»: vuelve mañana a la hora de avisar */
export function snoozeUntil(hour: number, now = new Date()) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour).getTime();
}

// --- Textos y colores ---------------------------------------------------------------------------------

/** Los colores van por el estado, no por la tienda: azul en camino, naranja llega hoy, morado cerca, verde entregado, rojo un problema */
export const PACKAGE_TONES: Record<Exclude<PackageVariant, "summary">, { light: string; color: string; dark: string; soft: string }> = {
    transit: { light: "#3b82f6", color: "#2563eb", dark: "#1e3a8a", soft: "#93c5fd" },
    today: { light: "#e0581a", color: "#c2410c", dark: "#7c2d12", soft: "#fdba74" },
    near: { light: "#8b5cf6", color: "#7c3aed", dark: "#4c1d95", soft: "#c4b5fd" },
    delivered: { light: "#1f9d55", color: "#14813f", dark: "#0b4f27", soft: "#86efac" },
    problem: { light: "#ef4444", color: "#dc2626", dark: "#7f1d1d", soft: "#fca5a5" },
};

/**
 * El color de un paquete en una lista: morado si va en reparto (como «ya está cerca»), naranja si
 * llega hoy (aunque el correo dijera «en camino») o es para recoger
 */
export function toneOf(p: Pick<PackageCardData, "status" | "stops" | "near" | "eta" | "pickup">, today: string) {
    if (p.status === "out" && !p.pickup) return PACKAGE_TONES.near;
    const variant = variantOf(p);
    return PACKAGE_TONES[variant === "transit" && p.eta === today ? "today" : variant];
}

/** «Audífonos inalámbricos Bluetooth con cancelación…» → «Audífonos inalámbricos Bluetooth» (hasta `max` letras, por palabras) */
export function shortName(product: string | null, max = 30): string {
    if (!product) return "Tu compra";
    if (product.length <= max) return product;
    const words = product.split(" ");
    let out = "";
    for (const w of words) {
        if ((out ? out.length + 1 : 0) + w.length > max) break;
        out = out ? `${out} ${w}` : w;
    }
    return (out || product.slice(0, max)).replace(/\s+(con|de|del|para|y|en|la|el|-|,)$/i, "");
}

/** Para la píldora: la primera palabra («Audífonos») */
export const pillName = (product: string | null) => shortName(product?.split(/[\s,(]/)[0] ?? null, 14);

/** La etiqueta corta del día: «Hoy», «Mañana», «Jue 24» */
export function dayChip(iso: string | null, today: string): string | null {
    if (!iso) return null;
    if (iso === today) return "Hoy";
    if (iso === addDays(today, 1)) return "Mañana";
    const [weekday, day] = shortDate(iso).split(" ");
    return `${weekday.slice(0, 3)} ${day}`;
}

/** El estado en una línea (las filas del resumen, de la píldora y de Configuración) */
export function statusText(p: Pick<PackageCardData, "status" | "problem" | "eta" | "stops" | "near" | "door" | "pickup">, today: string): string {
    switch (p.status) {
        case "ordered":
            return "Preparando";
        case "out":
            return p.pickup ? "Para recoger" : p.door ? "En tu puerta" : p.stops !== null && p.stops > 0 ? `A ${p.stops} ${p.stops === 1 ? "parada" : "paradas"}` : p.near ? "Ya está cerca" : "En reparto";
        case "delivered":
            return "Entregado";
        case "canceled":
            return "Cancelado";
        case "problem":
            return p.problem === "delayed" ? "Retraso" : p.problem === "returned" ? "Devuelto" : p.problem === "failed" ? "No entregado" : "Problema";
        default:
            return p.eta === today ? "Llega hoy" : dayChip(p.eta, today) ?? "En camino";
    }
}
