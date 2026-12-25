export type NotificationVariant =
    | "default"
    | "success"
    | "info"
    | "warning"
    | "danger";

export type NotificationOrigin = "windows" | "network" | "local";

export interface DockNotification {
    id: string;
    variant?: NotificationVariant;
    title: string;
    source?: string; // "Whatsapp"
    message: string;
    count?: number;
    receivedAt: number; // ms; con count > 1 es la llegada más reciente
    sentAt?: number; // ms; de la nube: cuándo se mandó (llega cuando el dock se conecta)
    origin?: NotificationOrigin;
    appId?: string; // AppUserModelId de Windows: icono y abrir la app
    windowsIds?: string[]; // ids en el centro de notificaciones de Windows (varias si se agruparon)
    // Recibido del teléfono: lo que se abre (null = la carpeta), o se muestra en su carpeta con `reveal`
    share?: { id: string | null; reveal?: boolean; image?: boolean };
}

// Cómo trata el dock las notificaciones de una app
export type AppRuleLevel = "ignore" | "quiet" | "normal" | "priority";

export type NotificationsStatus = "starting" | "ready" | "denied" | "error" | "missing";

export interface NotificationsInfo {
    status: NotificationsStatus;
    windowsIds: string[] | null; // null hasta que el helper termina su primer escaneo
    icons: Record<string, string>;
}

// Clave con la que se agrupan reglas e iconos: el id de Windows o, si no hay, el nombre
export const appKey = (n: Pick<DockNotification, "appId" | "source">) => n.appId || n.source || "Sistema";
