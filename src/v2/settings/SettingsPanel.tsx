"use client";

import { Bell, CloudSun, Info, LayoutGrid, Palette, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { AppearanceSection } from "./sections/AppearanceSection";
import { PlaceholderSection } from "./sections/PlaceholderSection";
import { WeatherSection } from "./sections/WeatherSection";

interface SettingsSection {
    id: string;
    label: string;
    icon: LucideIcon;
    component: ComponentType;
}

const SECTIONS: SettingsSection[] = [
    { id: "appearance", label: "Apariencia", icon: Palette, component: AppearanceSection },
    {
        id: "notifications",
        label: "Notificaciones",
        icon: Bell,
        component: () => (
            <PlaceholderSection
                title="Notificaciones"
                description="Avisos emergentes y sonido"
                options={["Mostrar aviso emergente", "Duración del aviso", "Reproducir sonido", "Sonido personalizado", "Volumen"]}
            />
        ),
    },
    { id: "weather", label: "Clima", icon: CloudSun, component: WeatherSection },
    {
        id: "widgets",
        label: "Widgets",
        icon: LayoutGrid,
        component: () => (
            <PlaceholderSection
                title="Widgets"
                description="Qué píldoras se muestran y dónde"
                options={["Reloj", "Calendario", "Reproductor", "Juegos", "Notificaciones"]}
            />
        ),
    },
    {
        id: "general",
        label: "General",
        icon: SlidersHorizontal,
        component: () => (
            <PlaceholderSection
                title="General"
                description="Comportamiento de la aplicación"
                options={["Iniciar con Windows", "Pantalla del dock", "Idioma"]}
            />
        ),
    },
    {
        id: "about",
        label: "Acerca de",
        icon: Info,
        component: () => (
            <PlaceholderSection
                title="Acerca de"
                description="Información de la aplicación"
                options={["Versión", "Buscar actualizaciones"]}
            />
        ),
    },
];

export function SettingsPanel() {
    const [activeId, setActiveId] = useState(SECTIONS[0].id);
    const Active = SECTIONS.find((s) => s.id === activeId)!.component;

    return (
        // Evita que los clics dentro del panel cierren la píldora
        <div className="flex h-80 w-[460px] cursor-default" onClick={(e) => e.stopPropagation()}>
            <nav className="flex w-36 shrink-0 flex-col gap-0.5 border-r border-white/10 pr-2">
                <p className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wide text-white/40">
                    Configuración
                </p>
                {SECTIONS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        type="button"
                        onClick={() => setActiveId(id)}
                        className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                            id === activeId ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5 hover:text-white"
                        }`}
                    >
                        <Icon className="size-3.5 shrink-0" />
                        {label}
                    </button>
                ))}
            </nav>

            <div className="min-w-0 flex-1 overflow-y-auto pl-4 pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.2)_transparent]">
                <Active />
            </div>
        </div>
    );
}
