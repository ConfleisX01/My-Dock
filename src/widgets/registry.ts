import type { ComponentType } from "react";
import { CalendarWidget } from "./pill/CalendarWidget";
import { ClockWidget } from "./pill/ClockWidget";
import { LauncherWidget } from "./pill/LauncherWidget";
import { NotificationsWidget } from "./pill/NotificationsWidget";
import { PlayerWidget } from "./pill/PlayerWidget";
import { ProductivityWidget } from "./pill/ProductivityWidget";
import { SettingsWidget } from "./pill/SettingsWidget";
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
    { id: "player", zone: "right", component: PlayerWidget },
    { id: "launcher", zone: "right", component: LauncherWidget },
    { id: "productivity", zone: "right", component: ProductivityWidget },
    { id: "notifications", zone: "right", component: NotificationsWidget },
    { id: "settings", zone: "right", component: SettingsWidget },
];
