// Conexión con el teléfono por la red local: avisos e imágenes (src-tauri/src/remote.rs)

export interface RemoteInfo {
    listening: boolean; // el servidor está abierto
    error: string | null; // por qué no lo está (p. ej. el puerto ocupado)
    port: number;
    address: string | null; // IPv4 de la PC en la red local
    token: string;
    firewall: boolean | null; // ¿existe la regla de entrada? null = no se pudo comprobar
}

export interface RemoteFirewallResult {
    ok: boolean;
    error?: string;
    info: RemoteInfo | null;
}
