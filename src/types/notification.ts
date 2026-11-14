export type NotificationVariant =
    | "default"
    | "success"
    | "info"
    | "warning"
    | "danger";

export interface DockNotification {
    id: string;
    variant?: NotificationVariant;
    title: string;
    source?: string; // "Whatsapp"
    message: string;
    count?: number;
}
