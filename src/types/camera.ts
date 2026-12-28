/** Lo que el dock sabe de la cámara de la entrada (src-tauri/src/camera.rs): todo menos la contraseña */
export interface CameraConfig {
    /** Con dirección, usuario y contraseña */
    configured: boolean;
    /** De dónde salen los datos: Configuración, o .env.local (solo en desarrollo) */
    source: "saved" | "env" | null;
    host: string;
    port: number;
    user: string;
    channel: number;
    hasPassword: boolean;
    /** La cámara no aceptó el usuario o la contraseña: no se vuelve a intentar hasta cambiarlos */
    rejected: boolean;
}

/** Lo que se guarda desde Configuración. Sin contraseña (null o vacía), se queda la guardada */
export interface CameraConfigInput {
    host: string;
    port: number;
    user: string;
    password: string | null;
    channel: number;
}

/** Por qué no salió una foto: falta configurarla, no aceptó el acceso, no responde o no mandó una foto */
export interface CameraFail {
    code: "config" | "auth" | "network" | "photo";
    message: string;
}

/** Cómo sale la cámara en la tarjeta de un paquete: ya está cerca, o en tu puerta (más grande y más tiempo) */
export type CameraView = "near" | "door";
