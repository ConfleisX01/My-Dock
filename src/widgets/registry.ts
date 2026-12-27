import type { ComponentType } from "react";
import { CalendarWidget } from "./pill/CalendarWidget";
import { ClipboardWidget } from "./pill/ClipboardWidget";
import { ClockWidget } from "./pill/ClockWidget";
import { ExpensesWidget } from "./pill/ExpensesWidget";
import { HueWidget } from "./pill/HueWidget";
import { LauncherWidget } from "./pill/LauncherWidget";
import { NotificationsWidget } from "./pill/NotificationsWidget";
import { PackagesWidget } from "./pill/PackagesWidget";
import { PlayerWidget } from "./pill/PlayerWidget";
import { PrivacyWidget } from "./pill/PrivacyWidget";
import { ProductivityWidget } from "./pill/ProductivityWidget";
import { SettingsWidget } from "./pill/SettingsWidget";
import { SystemWidget } from "./pill/SystemWidget";
import { WeatherWidget } from "./pill/WeatherWidget";

/**
 * Componente de cada píldora de la barra superior. El orden, la zona y si se muestra están en
 * Configuración › Píldoras (ver pill-layout.ts y settings.store).
 */
export const PILL_COMPONENTS: Record<string, ComponentType> = {
    clock: ClockWidget,
    calendar: CalendarWidget,
    weather: WeatherWidget,
    system: SystemWidget,
    privacy: PrivacyWidget,
    player: PlayerWidget,
    hue: HueWidget,
    packages: PackagesWidget,
    expenses: ExpensesWidget,
    launcher: LauncherWidget,
    productivity: ProductivityWidget,
    clipboard: ClipboardWidget,
    notifications: NotificationsWidget,
    settings: SettingsWidget,
};
