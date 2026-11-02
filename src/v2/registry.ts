import { ClockWidget } from "./widgets/Clock";
import { CalendarWidget } from "./widgets/Calendar";
import { NotificationsWidget } from "./widgets/Notifications";
import type React from "react";
import PlayerWidget from "./widgets/Player";

export interface WidgetDef {
    id: string;
    zone: "left" | "right";
    component: React.ComponentType;
};

export const Widgets: WidgetDef[] = [
    { id: "clock", zone: "left", component: ClockWidget },
    { id: "calendar", zone: "left", component: CalendarWidget },
    { id: "player", zone: "right", component: PlayerWidget },
    { id: "notifications", zone: "right", component: NotificationsWidget },
];