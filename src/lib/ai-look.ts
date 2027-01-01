import { CalendarDays, CloudSun, Coffee, Cpu, Lightbulb, Package, Sparkles, Wallet, type LucideIcon } from "lucide-react";
import type { AiCategory } from "@/types/ai";

/** El color (r,g,b) y el icono de cada categoría de los avisos de la IA (la tarjeta y Configuración) */
export const AI_LOOK: Record<AiCategory, { rgb: string; icon: LucideIcon }> = {
    finanzas: { rgb: "52,211,153", icon: Wallet },
    paquetes: { rgb: "251,191,36", icon: Package },
    hogar: { rgb: "251,146,60", icon: Lightbulb },
    descanso: { rgb: "167,139,250", icon: Coffee },
    agenda: { rgb: "56,189,248", icon: CalendarDays },
    clima: { rgb: "34,211,238", icon: CloudSun },
    sistema: { rgb: "161,161,170", icon: Cpu },
    otro: { rgb: "244,114,182", icon: Sparkles },
};
