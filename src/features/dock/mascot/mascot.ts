import type { NotificationVariant } from "../types";

export type MascotMood = "idle" | "sleepy" | "listening" | "alert" | "worried" | "happy";

export const DEFAULT_ACCENT = "#a78bfa";
export const LISTENING_ACCENT = "#c084fc";

export const VARIANT_ACCENT: Record<NotificationVariant, string> = {
    default: "#a78bfa",
    success: "#34d399",
    info: "#38bdf8",
    warning: "#fbbf24",
    danger: "#fb7185",
};

export function variantToMood(variant: NotificationVariant = "default"): MascotMood {
    switch (variant) {
        case "success":
            return "happy";
        case "danger":
            return "worried";
        default:
            return "alert";
    }
}