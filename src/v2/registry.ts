import type React from "react";
import { ClockWidget } from "./widgets/Clock";
import { CalendarWidget } from "./widgets/Calendar";
import { NotificationsWidget } from "./widgets/Notifications";
import PlayerWidget from "./widgets/Player";
import { ShortcutWidget } from "./widgets/Shortcut";
import { NotificationToastWidget } from "./widgets/NotificationToast";
import { SettingsWidget } from "./widgets/Settings";
import { WeatherWidget } from "./widgets/Weather";

export interface WidgetDef {
    id: string;
    zone: "left" | "right";
    component: React.ComponentType;
};

export const Widgets: WidgetDef[] = [
    { id: "clock", zone: "left", component: ClockWidget },
    { id: "calendar", zone: "left", component: CalendarWidget },
    { id: "weather", zone: "left", component: WeatherWidget },
    { id: "player", zone: "right", component: PlayerWidget },
    { id: "launcher", zone: "right", component: ShortcutWidget },
    { id: "notifications", zone: "right", component: NotificationsWidget },
    { id: "settings", zone: "right", component: SettingsWidget },
    { id: "notification-toast", zone: "right", component: NotificationToastWidget },
];