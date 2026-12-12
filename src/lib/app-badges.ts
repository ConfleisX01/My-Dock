import type { PinnedApp } from "@/types/apps";
import type { DockNotification } from "@/types/notification";

// Igual sin distinguir mayúsculas ("Whatsapp" y "WhatsApp" son la misma app)
const same = (a?: string, b?: string) => !!a && !!b && a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/**
 * ¿Es esta notificación de esa app fijada? Por el AppUserModelID que da Windows (coincide con el
 * target de las apps fijadas desde la lista de instaladas) o, si no, por el nombre de la fuente:
 * cubre las fijadas por ruta (p. ej. Steam) y los avisos que llegan por red sin appId.
 */
export const belongsToApp = (n: DockNotification, app: Pick<PinnedApp, "target" | "name">) =>
    same(n.appId, app.target) || same(n.source, app.name);
