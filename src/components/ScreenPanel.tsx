import { useEffect, type ComponentType, type Key } from "react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { Bell, Cloud, LayoutDashboard, Monitor, Pen, type LucideIcon } from "lucide-react";
import { CloseButton, Tag, TagGroup } from "@heroui/react";
import { cn } from "cn";
import { AppearanceSection } from "@/components/sections/AppearanceSection";
import { DisplaySection } from "@/components/sections/DisplaySection";
import { NotificationsSection } from "@/components/sections/NotificationsSection";
import { WeatherSection } from "@/components/sections/WeatherSection";
import { WidgetsSection } from "@/components/sections/WidgetsSection";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";

const SECTIONS: { id: ScreenSection; label: string; icon: LucideIcon; component: ComponentType }[] = [
    { id: "appearance", label: "Apariencia", icon: Pen, component: AppearanceSection },
    { id: "weather", label: "Clima", icon: Cloud, component: WeatherSection },
    { id: "widgets", label: "Widgets", icon: LayoutDashboard, component: WidgetsSection },
    { id: "notifications", label: "Notificaciones", icon: Bell, component: NotificationsSection },
    { id: "display", label: "Pantalla", icon: Monitor, component: DisplaySection },
];

export function ScreenPanel() {
    const isOpen = useScreenPanelStore((s) => s.isOpen);
    const close = useScreenPanelStore((s) => s.close);

    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [isOpen, close]);

    return (
        <AnimatePresence>
            {isOpen && (
                <div key="screen-panel" data-island-exclude className="absolute inset-0 z-900 flex items-center justify-center">
                    <motion.div
                        data-interactive
                        aria-hidden
                        onClick={close}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="absolute inset-0 bg-black/40"
                    />
                    <SettingsDialog onClose={close} />
                </div>
            )}
        </AnimatePresence>
    );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
    const section = useScreenPanelStore((s) => s.section);
    const setSection = useScreenPanelStore((s) => s.setSection);
    const Active = (SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]).component;

    const handleSelection = (keys: Set<Key> | "all") => {
        if (keys === "all") return;
        const [key] = keys;
        if (key) setSection(key as ScreenSection);
    };

    return (
        <motion.div
            data-interactive
            role="dialog"
            aria-modal
            aria-labelledby="screen-panel-title"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
            style={{ width: 700, maxHeight: "min(800px, calc(100vh - 96px))" }}
            className={cn(
                "relative flex flex-col overflow-hidden rounded-2xl border border-zinc-900 bg-zinc-950",
                "text-zinc-300 shadow-2xl shadow-black/50"
            )}
        >
            <div className="flex flex-col gap-3 border-b border-white/5 p-4 pb-3">
                <div className="flex items-start justify-between">
                    <div>
                        <h2 id="screen-panel-title" className="text-lg font-bold text-zinc-100">Configuración</h2>
                        <small className="text-zinc-500">Ajusta la apariencia y el comportamiento de las islas del dock</small>
                    </div>
                    <CloseButton aria-label="Cerrar configuración" onPress={onClose} />
                </div>

                <TagGroup
                    aria-label="Secciones de configuración"
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[section]}
                    onSelectionChange={handleSelection}
                >
                    <TagGroup.List>
                        {SECTIONS.map(({ id, label, icon: Icon }) => (
                            <Tag key={id} id={id}>
                                <Icon className="size-3.5" />
                                {label}
                            </Tag>
                        ))}
                    </TagGroup.List>
                </TagGroup>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]">
                <motion.div
                    key={section}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18 }}
                >
                    <Active />
                </motion.div>
            </div>
        </motion.div>
    );
}
