import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { MapPin, MapPinOff } from "lucide-react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { MAP_TEXT, mapFailed } from "@/lib/delivery-map";
import type { MapEvent, MapRect, MapState, PackageMap } from "@/types/mercadolibre";

/** Lo que tarda la tarjeta en quedarse quieta al entrar: antes, el mapa no caería en su hueco */
const SETTLE_MS = 750;
/** Las esquinas del hueco: arriba, las de la tarjeta (rounded-[30px]); abajo, rectas */
const RADIUS: [number, number, number, number] = [30, 30, 0, 0];
const GRID = "linear-gradient(rgba(255,255,255,.07) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.07) 1px, transparent 1px)";

/**
 * El mapa del repartidor arriba de «ya está cerca» (src-tauri/src/mercadolibre.rs): un hueco de lado
 * a lado sobre el que Rust pone la página de tu compra de Mercado Libre, de la que solo se ve el
 * mapa. Mientras carga, el hueco dice qué hace (y, en las de prueba, por qué no salió). El mapa se
 * quita en cuanto la tarjeta empieza a irse o a recogerse: una ventana no sigue su animación. Si no
 * sale en una de verdad, `onGone` (la tarjeta sigue sin él).
 */
export function DeliveryMap({ map, test, active, color, onGone, className = "" }: { map: PackageMap; test: boolean; active: boolean; color: string; onGone?: () => void; className?: string }) {
    const slot = useRef<HTMLDivElement>(null);
    const present = useIsPresent();
    const reduce = useReducedMotion();
    const api = window.dockApi?.mercadolibre;
    // Fuera de la app de escritorio (la vista previa en el navegador) no hay mapa
    const [view, setView] = useState<{ state: MapState; info: string | null }>(() => ({ state: api ? "start" : "error", info: null }));
    /** El número del mapa de ahora (lo da openMap) y el último aviso que llegó antes de saberlo */
    const number = useRef<number | null>(null);
    const early = useRef<MapEvent | null>(null);
    const show = active && present && !!api;

    const take = useCallback(
        (e: Pick<MapEvent, "state" | "info">) => {
            setView({ state: e.state, info: e.info });
            if (!test && mapFailed(e.state)) onGone?.();
        },
        [test, onGone],
    );
    // Los avisos y la apertura la usan sin depender de ella (abrir otra vez cerraría el mapa)
    const latest = useRef(take);
    useEffect(() => {
        latest.current = take;
    });

    useEffect(() => {
        if (!api) return;
        return api.onMap((e) => {
            if (number.current === null) early.current = e;
            else if (e.map === number.current) latest.current(e);
        });
    }, [api]);

    useEffect(() => {
        if (!show || !api) return;
        let cancelled = false;
        const rect = (): MapRect | null => {
            const r = slot.current?.getBoundingClientRect();
            return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
        };
        const open = setTimeout(() => {
            const r = rect();
            if (!r) return;
            api.openMap({ id: map.id, product: map.product, url: map.url ?? null, order: map.order ?? null, rect: r, radius: RADIUS })
                .then((n) => {
                    if (cancelled) return;
                    number.current = n;
                    const before = early.current;
                    early.current = null;
                    if (before?.map === n) latest.current(before);
                })
                .catch(() => {
                    if (!cancelled) latest.current({ state: "error", info: null });
                });
        }, SETTLE_MS);
        // Otra vez al rato, por si la tarjeta se movió un poco
        const again = setTimeout(() => {
            const r = rect();
            if (r) void api.moveMap(r).catch(() => undefined);
        }, SETTLE_MS + 900);
        return () => {
            cancelled = true;
            clearTimeout(open);
            clearTimeout(again);
            number.current = null;
            early.current = null;
            void api.closeMap().catch(() => undefined);
        };
    }, [show, api, map.id, map.product, map.url, map.order]);

    const failed = mapFailed(view.state);
    return (
        <div ref={slot} className={`relative h-[236px] overflow-hidden bg-[#160f2b] ${className}`}>
            {/* Mientras llega el de verdad: una cuadrícula con el color de la tarjeta */}
            <div aria-hidden="true" className="absolute inset-0" style={{ backgroundImage: GRID, backgroundSize: "28px 28px" }} />
            <div aria-hidden="true" className="absolute inset-0" style={{ background: `radial-gradient(60% 55% at 50% 42%, ${color}66, transparent 70%)` }} />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-10 text-center">
                <span className="relative flex size-11 items-center justify-center rounded-full bg-white" style={{ color }}>
                    {createElement(failed ? MapPinOff : MapPin, { className: "size-5", strokeWidth: 2.2 })}
                    {!failed && !reduce && (
                        <motion.span
                            aria-hidden="true"
                            className="absolute inset-0 rounded-full"
                            style={{ boxShadow: "0 0 0 2px rgba(255,255,255,.9)" }}
                            initial={{ scale: 1, opacity: 0.9 }}
                            animate={{ scale: 1.9, opacity: 0 }}
                            transition={{ duration: 1.5, repeat: Infinity, ease: "easeOut" }}
                        />
                    )}
                </span>
                <p className="text-[13px] font-semibold leading-snug text-white/90">{MAP_TEXT[view.state]}</p>
                {test && failed && view.info && <p className="text-[10px] leading-snug text-white/55">{view.info}</p>}
            </div>
        </div>
    );
}
