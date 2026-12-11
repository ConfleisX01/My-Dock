import { useEffect, useRef, useState } from "react";
import * as motion from "motion/react-client";
import { X } from "lucide-react";
import type { OpenWindow, WindowAction } from "@/types/apps";
import type { ThumbnailSlot } from "@/types/taskbar";

const MAX_PREVIEWS = 6;

/**
 * Las miniaturas de una ventana de la barra son de un solo dueño a la vez (Rust deja justo las
 * que se le mandan): las vistas previas más recientes mandan; las anteriores dejan de pedir.
 */
let owner = 0;
let nextId = 0;

const windowAction = (action: WindowAction, hwnd: string) => void window.dockApi?.windowAction?.(action, hwnd);

/**
 * Vistas previas de las ventanas de una app (al pasar el puntero por su icono), como en la barra
 * de Windows. Cada tarjeta deja un hueco donde DWM pinta la ventana en vivo (thumbnails.rs);
 * mientras no se pinta (minimizada) se ve el icono. Clic: al frente; la X la cierra.
 */
export function WindowPreviews({ windows, name, icon, vertical, position, onDone }: {
    windows: OpenWindow[];
    name: string;
    icon: string | null;
    /** Barra en un lateral: tarjetas en columna */
    vertical: boolean;
    /** Clases de posición respecto al icono (hacia dentro de la pantalla) */
    position: string;
    /** Tras elegir una ventana */
    onDone: () => void;
}) {
    const list = windows.slice(0, MAX_PREVIEWS);
    const more = windows.length - list.length;
    const boxes = useRef(new Map<string, HTMLDivElement>());
    const current = useRef(list);
    const [ready, setReady] = useState(false); // ya visible del todo: las miniaturas no se animan
    const [painted, setPainted] = useState<string[]>([]);
    const key = list.map((w) => w.hwnd).join(" ");

    useEffect(() => {
        current.current = list;
    });

    // Mientras están abiertas: si los huecos se mueven (la lupa mueve el icono), se recolocan
    useEffect(() => {
        const api = window.dockApi?.taskbar?.thumbnails;
        if (!ready || !api) return;
        const id = ++nextId;
        owner = id;
        let frame = 0;
        let last = "";
        let alive = true;
        const tick = () => {
            if (owner !== id) return;
            const slots: ThumbnailSlot[] = current.current.flatMap((w) => {
                const r = boxes.current.get(w.hwnd)?.getBoundingClientRect();
                return r ? [{ hwnd: w.hwnd, x: r.x, y: r.y, width: r.width, height: r.height }] : [];
            });
            const now = slots.map((s) => `${s.hwnd}:${Math.round(s.x)},${Math.round(s.y)},${Math.round(s.width)},${Math.round(s.height)}`).join(" ");
            if (now !== last) {
                last = now;
                void api(slots).then((shown) => alive && setPainted(shown), () => {});
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => {
            alive = false;
            cancelAnimationFrame(frame);
            if (owner === id) {
                owner = 0;
                void api([]);
            }
        };
    }, [ready, key]);

    return (
        <div data-interactive data-popover data-no-drag className={`absolute z-30 ${position}`}>
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.12 }}
                onAnimationComplete={() => setReady(true)}
                className={`pill-scope flex ${vertical ? "flex-col" : "flex-row"} items-center gap-1 rounded-2xl border border-(--pill-border) pill-surface p-1.5 text-(--pill-fg) shadow-2xl shadow-black/40 backdrop-blur-xl`}
            >
                {list.map((w) => {
                    const live = painted.includes(w.hwnd);
                    return (
                        <div
                            key={w.hwnd}
                            role="button"
                            tabIndex={-1}
                            aria-label={`Ir a ${w.title || name}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                // Ya al frente: se queda (activarla otra vez la minimizaría)
                                if (!w.active) windowAction("activate", w.hwnd);
                                onDone();
                            }}
                            className={`group/card flex w-52 cursor-default flex-col gap-1 rounded-xl p-1.5 transition-colors hover:bg-pill-fg/10 ${w.active ? "bg-pill-fg/10" : ""}`}
                        >
                            <div className="flex h-5 items-center gap-1.5 px-0.5">
                                {icon && <img src={icon} alt="" draggable={false} className="size-4 shrink-0 object-contain" />}
                                <span className="min-w-0 flex-1 truncate text-[11px]">{w.title || name}</span>
                                <button
                                    type="button"
                                    aria-label={`Cerrar ${w.title || name}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        windowAction("close", w.hwnd);
                                    }}
                                    className="flex size-5 shrink-0 items-center justify-center rounded-md opacity-0 transition hover:bg-red-500/80 hover:text-white group-hover/card:opacity-80"
                                >
                                    <X className="size-3" />
                                </button>
                            </div>
                            <div
                                ref={(node) => {
                                    if (node) boxes.current.set(w.hwnd, node);
                                    else boxes.current.delete(w.hwnd);
                                }}
                                className="flex h-28 w-full flex-col items-center justify-center gap-1 rounded-lg bg-black/20"
                            >
                                {!live && (
                                    <>
                                        {icon ? (
                                            <img src={icon} alt="" draggable={false} className="size-10 object-contain opacity-80" />
                                        ) : (
                                            <span className="text-xl font-semibold opacity-60">{name.slice(0, 1).toUpperCase()}</span>
                                        )}
                                        {w.minimized && <span className="text-[10px] opacity-50">Minimizada</span>}
                                    </>
                                )}
                            </div>
                        </div>
                    );
                })}
                {more > 0 && <span className="px-2 text-[11px] opacity-60">+{more}</span>}
            </motion.div>
        </div>
    );
}
