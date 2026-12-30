import type { CameraConfig, CameraFail, CameraView } from "@/types/camera";

// La cámara de la entrada en las tarjetas de los paquetes: los datos y las fotos los lleva Rust
// (src-tauri/src/camera.rs) y la vista, src/alert/CameraView.tsx. Aquí, si se puede usar y en
// qué tarjetas sale.

/** Cuánto se queda la tarjeta con el repartidor en tu puerta: lo que tarda en llegar a la puerta y dejarlo */
export const DOOR_CAMERA_MS = 30_000;
/** Con la cámara, la de «ya está cerca» dura al menos esto */
export const NEAR_CAMERA_MS = 15_000;
/** Lo que se espera antes de pedir otra foto si una falló (la cámara no responde un momento) */
export const CAMERA_RETRY_MS = 2_500;
/** Cuánto se ve en vivo (una foto tras otra); la de «en tu puerta» se queda hasta cerrarla */
export const CAMERA_LIVE_MS = 3 * 60_000;
/** Pasado ese rato, una foto cada tanto: el XVR no tiene que preparar una por segundo toda la tarde */
export const CAMERA_SLOW_MS = 5_000;

let ready = false;

/** Si la cámara tiene sus datos y los aceptó (lo sabe el dock desde que arranca o se guardan) */
export const cameraReady = () => ready;

/** Le pregunta a Rust cómo está la cámara (al arrancar y al guardar sus datos) */
export async function refreshCamera(): Promise<CameraConfig | null> {
    const config = (await window.dockApi?.camera?.config().catch(() => null)) ?? null;
    ready = !!config?.configured && !config.rejected;
    return config;
}

/** Lo de Configuración ya guardado, sin preguntar otra vez */
export function noteCamera(config: CameraConfig) {
    ready = config.configured && !config.rejected;
}

/** En qué tarjeta sale: «ya está cerca» y, más grande, «en tu puerta» */
export function cameraFor(variant: string, door: boolean | undefined): CameraView | undefined {
    if (variant !== "near") return undefined;
    return door ? "door" : "near";
}

/** El error de una foto (lo manda Rust como { code, message }) */
export function cameraFail(err: unknown): CameraFail {
    if (err && typeof err === "object" && "code" in err && "message" in err) return err as CameraFail;
    return { code: "network", message: typeof err === "string" ? err : "No se pudo ver la cámara" };
}
