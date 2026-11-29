import type { ComponentType } from "react";
import { CalendarWidget } from "./pill/CalendarWidget";
import { ClipboardWidget } from "./pill/ClipboardWidget";
import { ClockWidget } from "./pill/ClockWidget";
import { LauncherWidget } from "./pill/LauncherWidget";
import { NotificationsWidget } from "./pill/NotificationsWidget";
import { PlayerWidget } from "./pill/PlayerWidget";
import { PrivacyWidget } from "./pill/PrivacyWidget";
import { ProductivityWidget } from "./pill/ProductivityWidget";
import { SettingsWidget } from "./pill/SettingsWidget";
import { SystemWidget } from "./pill/SystemWidget";
import { WeatherWidget } from "./pill/WeatherWidget";

export interface WidgetDefinition {
    id: string;
    zone: "left" | "right";
    component: ComponentType;
}

/** Píldoras de la barra superior, en orden de aparición dentro de su zona. */
export const PILL_WIDGETS: WidgetDefinition[] = [
    { id: "clock", zone: "left", component: ClockWidget },
    { id: "calendar", zone: "left", component: CalendarWidget },
    { id: "weather", zone: "left", component: WeatherWidget },
    { id: "system", zone: "left", component: SystemWidget },
    // Solo aparece con el micrófono o la cámara en uso; la primera de la derecha, cerca del centro
    { id: "privacy", zone: "right", component: PrivacyWidget },
    { id: "player", zone: "right", component: PlayerWidget },
    { id: "launcher", zone: "right", component: LauncherWidget },
    { id: "productivity", zone: "right", component: ProductivityWidget },
    { id: "clipboard", zone: "right", component: ClipboardWidget },
    { id: "notifications", zone: "right", component: NotificationsWidget },
    { id: "settings", zone: "right", component: SettingsWidget },
];
