import { Bell, CloudSun, Info, LayoutGrid, Palette, SlidersHorizontal } from "lucide-react";
import { SectionedPanel, type PanelSection } from "@/components/SectionedPanel";
import { AppearanceSection } from "@/components/sections/AppearanceSection";
import { PlaceholderSection } from "@/components/sections/PlaceholderSection";
import { WeatherSection } from "@/components/sections/WeatherSection";

const SECTIONS: PanelSection[] = [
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
    return <SectionedPanel title="Configuración" sections={SECTIONS} />;
}
