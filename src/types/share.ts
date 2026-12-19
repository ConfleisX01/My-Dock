// Compartir con el teléfono por la red local: imágenes (src-tauri/src/share.rs) y textos, enlaces y
// portapapeles (src-tauri/src/share_text.rs)

export interface ShareSettings {
    enabled: boolean; // interruptor general: archivos, textos, enlaces y portapapeles
    folder: string | null; // dónde se guardan las imágenes recibidas; null = Imágenes\My Dock
    filesFolder: string | null; // dónde se guarda el resto; null = Descargas\My Dock
    maxMb: number; // tamaño máximo de cada archivo recibido
    allowPrograms: boolean; // aceptar programas y scripts (.exe, .bat, .ps1…)
    notify: boolean; // notificación al recibir
    copy: boolean; // copiar al portapapeles lo último recibido
    keepHours: number; // horas que lo ofrecido sigue disponible (0 = siempre)
    receiveText: boolean; // el teléfono puede copiar textos en el portapapeles de la PC
    openLinks: boolean; // el teléfono puede abrir enlaces en el navegador de la PC
    readClipboard: boolean; // el teléfono puede leer lo copiado en la PC (nunca lo de gestores de contraseñas)
}

export interface ShareItem {
    id: string;
    name: string;
    size: number; // bytes
    at: number; // ms
    image: boolean; // imagen (con miniatura) u otro archivo
    url: string; // miniatura (http://dockshare.localhost/<id>); solo las imágenes
}

export interface ShareState {
    settings: ShareSettings;
    folder: string; // la carpeta de las imágenes en uso
    defaultFolder: string;
    filesFolder: string; // la del resto de archivos
    defaultFilesFolder: string;
    offered: ShareItem[]; // lo que la PC ofrece al teléfono (lo más reciente primero)
    received: ShareItem[]; // lo último que llegó del teléfono
}

export interface ShareAddResult {
    ok: boolean;
    added: number;
    skipped?: number; // elegidos que no se pudieron añadir (carpetas, ya no existen)
    error?: string;
    state: ShareState | null;
}

/** Lo que se puede cambiar desde la UI (las carpetas solo se quitan: se eligen con el diálogo) */
export type SharePatch = Partial<Omit<ShareSettings, "folder" | "filesFolder">> & { folder?: null; filesFolder?: null };

/** Las dos carpetas de lo recibido */
export type ShareTarget = "images" | "files";
