import { Bot, Cloud, CreditCard, Dumbbell, Gamepad2, Music, Newspaper, Package, Smartphone, Sparkles, Tv, Wifi, type LucideIcon } from "lucide-react";
import type { SubscriptionIcon } from "@/lib/subscriptions";

/** El icono de cada suscripción (se elige en Configuración › Tarjetas del centro) */
export const SUBSCRIPTION_ICONS: Record<SubscriptionIcon, { icon: LucideIcon; label: string }> = {
    tv: { icon: Tv, label: "Video" },
    music: { icon: Music, label: "Música" },
    cloud: { icon: Cloud, label: "Nube" },
    gamepad: { icon: Gamepad2, label: "Juegos" },
    sparkles: { icon: Sparkles, label: "Premium" },
    dumbbell: { icon: Dumbbell, label: "Gimnasio" },
    news: { icon: Newspaper, label: "Noticias" },
    wifi: { icon: Wifi, label: "Internet" },
    phone: { icon: Smartphone, label: "Teléfono" },
    bot: { icon: Bot, label: "IA" },
    package: { icon: Package, label: "Envíos" },
    card: { icon: CreditCard, label: "Otro" },
};

export const iconOf = (icon: SubscriptionIcon) => (SUBSCRIPTION_ICONS[icon] ?? SUBSCRIPTION_ICONS.card).icon;
