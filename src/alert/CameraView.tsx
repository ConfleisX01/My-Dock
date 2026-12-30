import { useEffect, useState } from "react";
import { CameraOff, LoaderCircle, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { CAMERA_LIVE_MS, CAMERA_RETRY_MS, CAMERA_SLOW_MS, cameraFail } from "@/lib/camera";
import type { CameraFail, CameraView as View } from "@/types/camera";

/**
 * La cámara de la entrada en la tarjeta de un paquete (src-tauri/src/camera.rs): pide una foto tras
 * otra mientras se ve (el XVR prepara poco más de una por segundo) y cambia a la nueva cuando ya está
 * lista, sin un cuadro en blanco entre las dos. Pasados unos minutos (la de «en tu puerta» se queda
 * hasta cerrarla), una cada pocos segundos. Si la cámara no acepta el usuario o la contraseña,
 * deja de pedir: los Dahua bloquean la cuenta tras varios fallos.
 *
 * near: dentro de la tarjeta de «ya está cerca» (compact: en chico, junto al producto, cuando el
 * mapa va arriba). door: de lado a lado, arriba de «en tu puerta».
 */
export function CameraView({ view, onClose, compact = false, className = "" }: { view: View; onClose?: () => void; compact?: boolean; className?: string }) {
    const [frame, setFrame] = useState<string | null>(null);
    // Fuera de la app de escritorio (la vista previa en el navegador) no hay cámara
    const [fail, setFail] = useState<CameraFail | null>(() => (window.dockApi?.camera ? null : { code: "config", message: "La cámara solo se ve en la app de escritorio" }));
    const reduce = useReducedMotion();

    useEffect(() => {
        const api = window.dockApi?.camera;
        if (!api) return;
        let alive = true;
        let shown: string | null = null;
        const since = Date.now();
        const run = async () => {
            while (alive) {
                try {
                    const bytes = await api.snapshot();
                    if (!alive) break;
                    const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
                    const img = new Image();
                    img.src = url;
                    await img.decode().catch(() => undefined);
                    if (!alive) {
                        URL.revokeObjectURL(url);
                        break;
                    }
                    setFrame(url);
                    setFail(null);
                    if (shown) URL.revokeObjectURL(shown);
                    shown = url;
                    if (Date.now() - since > CAMERA_LIVE_MS) await new Promise((resolve) => setTimeout(resolve, CAMERA_SLOW_MS));
                } catch (err) {
                    if (!alive) break;
                    const why = cameraFail(err);
                    setFail(why);
                    // Sin datos o sin acceso, otro intento no cambia nada
                    if (why.code === "config" || why.code === "auth") break;
                    await new Promise((resolve) => setTimeout(resolve, CAMERA_RETRY_MS));
                }
            }
        };
        void run();
        return () => {
            alive = false;
            if (shown) URL.revokeObjectURL(shown);
        };
    }, []);

    const live = !!frame && !fail;
    const door = view === "door";
    return (
        <div className={`relative aspect-video overflow-hidden bg-black/45 ${door ? "" : compact ? "rounded-[14px] ring-1 ring-white/12" : "rounded-[18px] ring-1 ring-white/12"} ${className}`}>
            {frame && (
                // object-fill: la foto del XVR viene aplastada (352×240 de una cámara 16:9) y así recupera su forma
                <img src={frame} alt="La cámara de la entrada" draggable={false} className={`size-full object-fill transition-opacity duration-300 ${fail ? "opacity-55" : ""}`} />
            )}
            {!frame && (
                <div className={`absolute inset-0 flex flex-col items-center justify-center text-center text-white/80 ${compact ? "gap-1 px-2 pt-4" : "gap-2 px-6"}`}>
                    {fail ? <CameraOff className={compact ? "size-5" : "size-6"} strokeWidth={2} /> : <LoaderCircle className={`${compact ? "size-5" : "size-6"} ${reduce ? "" : "animate-spin"}`} strokeWidth={2} />}
                    {/* En chico, solo si no salió (cargando basta la rueda) */}
                    {(!compact || fail) && <p className={`font-medium leading-snug ${compact ? "line-clamp-2 text-[10px]" : "text-[12px]"}`}>{fail ? fail.message : "Conectando con la cámara…"}</p>}
                </div>
            )}
            <span
                className={`absolute inline-flex items-center rounded-full bg-black/60 font-semibold text-white ${compact ? "left-1.5 top-1.5 gap-1 px-1.5 py-0.5 text-[10px]" : "left-2.5 top-2.5 gap-1.5 px-2 py-1 text-[11px]"}`}
            >
                <motion.span
                    className={`${compact ? "size-[6px]" : "size-[7px]"} rounded-full ${live ? "bg-red-500" : "bg-white/50"}`}
                    animate={live && !reduce ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
                    transition={live && !reduce ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
                />
                {live ? "En vivo" : fail && frame ? "Sin señal" : "Entrada"}
            </span>
            {frame && fail && !compact && <p className="absolute inset-x-2.5 bottom-2.5 truncate rounded-lg bg-black/60 px-2 py-1 text-[11px] text-white/90">{fail.message}</p>}
            {onClose && (
                <button
                    type="button"
                    data-interactive
                    onClick={onClose}
                    aria-label="Cerrar la cámara"
                    className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-white transition-[background-color,transform] hover:bg-black/75 active:scale-95"
                >
                    <X className="size-4" strokeWidth={2.4} />
                </button>
            )}
        </div>
    );
}
