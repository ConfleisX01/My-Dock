import { useEffect, useState } from "react";
import { mapReady, refreshSession } from "@/lib/delivery-map";
import { AUTO_GAP_MS, SETTLE_MS, readPurchase, stillGoing, unlinked } from "@/lib/ml-purchases";
import type { ListedChange } from "@/lib/packages";
import { usePackagesStore } from "@/stores/packages.store";

// Cada paquete de Mercado Libre con la página de su compra (src/lib/ml-purchases.ts): con cada aviso
// de uno que todavía no la tiene, el dock lee tu lista (un rato después, y como mucho cada 10
// minutos) y solo la enlaza. «Actualizar» en Configuración › Paquetes (readPurchases con `sync`)
// trae además los estados; las compras que no son de ningún paquete no se agregan (los paquetes salen
// de los correos). Lo que el mapa encuentra también se guarda.

export interface PurchasesResult {
    counts: Record<ListedChange, number>;
    /** Cuántas compras tenía tu lista y cuántas siguen en camino */
    total: number;
    going: number;
    /** Si no salió ninguna: qué había en la página (cuántos enlaces a compras) */
    info: string | null;
}

// Una lectura a la vez (Rust tampoco deja dos): la del botón espera a la automática
let queue: Promise<unknown> = Promise.resolve();
let lastAuto = 0;

/** Lee tu lista de Mercado Libre y la aplica a tus paquetes. `sync`: también los estados y las compras nuevas. Rechaza con el porqué */
export function readPurchases(sync: boolean): Promise<PurchasesResult> {
    const run = queue.then(async () => {
        const api = window.dockApi?.mercadolibre;
        if (!api) throw "Solo en la app de escritorio";
        const at = Date.now();
        const { purchases, info } = await api.purchases();
        const listed = purchases.map((p) => readPurchase(p, at));
        // Las que siguen en camino primero: se quedan con el paquete del producto
        const ordered = [...listed.filter(stillGoing), ...listed.filter((p) => !stillGoing(p))];
        const counts = usePackagesStore.getState().applyPurchases(ordered, at, sync);
        return { counts, total: listed.length, going: listed.filter(stillGoing).length, info };
    });
    queue = run.catch(() => undefined);
    return run;
}

/** Busca la compra de los que no la tienen (solo los enlaza) */
async function linkUnlinked() {
    const store = usePackagesStore.getState();
    const now = Date.now();
    const ids = unlinked(store.packages, now).map((p) => p.id);
    if (ids.length === 0) return;
    lastAuto = now;
    store.markLinkTried(ids, now);
    try {
        await readPurchases(false);
    } catch (err) {
        console.warn("[mercado libre] no se pudo leer tu lista:", typeof err === "string" ? err : "error");
    }
}

export function useMercadoLibreLinks() {
    const packages = usePackagesStore((s) => s.packages);
    const enabled = usePackagesStore((s) => s.settings.link);
    const [connected, setConnected] = useState(mapReady);

    // La sesión (al arrancar, al iniciarla o cerrarla) y la compra que encontró el mapa
    useEffect(() => {
        const api = window.dockApi?.mercadolibre;
        if (!api) return;
        let alive = true;
        void refreshSession().then((s) => alive && s && setConnected(s.connected));
        const offSession = api.onSession((s) => setConnected(s.connected));
        const offLinked = api.onLinked(({ id, url }) => usePackagesStore.getState().link(id, url));
        return () => {
            alive = false;
            offSession();
            offLinked();
        };
    }, []);

    // Un aviso cambió tus paquetes: si uno de Mercado Libre no tiene su compra, un rato después se lee tu lista
    useEffect(() => {
        if (!enabled || !connected || !window.dockApi?.mercadolibre) return;
        const now = Date.now();
        if (unlinked(packages, now).length === 0) return;
        const timer = setTimeout(() => void linkUnlinked(), Math.max(SETTLE_MS, lastAuto + AUTO_GAP_MS - now));
        return () => clearTimeout(timer);
    }, [packages, enabled, connected]);
}
