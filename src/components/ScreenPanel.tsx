import { useEffect, useRef, type ComponentType, type Key } from "react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { AppWindow, Bell, CalendarDays, Cloud, Gamepad2, Globe, Keyboard, LayoutDashboard, Monitor, PanelBottom, Pen, Smartphone, WalletCards, type LucideIcon } from "lucide-react";
import { CloseButton, Tag, TagGroup } from "@heroui/react";
import { cn } from "cn";
import { AppearanceSection } from "@/components/sections/AppearanceSection";
import { AppsSection } from "@/components/sections/AppsSection";
import { CalendarSection } from "@/components/sections/CalendarSection";
import { CloudSection } from "@/components/sections/CloudSection";
import { DisplaySection } from "@/components/sections/DisplaySection";
import { GameModeSection } from "@/components/sections/GameModeSection";
import { KeyboardSection } from "@/components/sections/KeyboardSection";
import { TaskbarSection } from "@/components/sections/TaskbarSection";
import { NotificationsSection } from "@/components/sections/NotificationsSection";
import { PhoneSection } from "@/components/sections/PhoneSection";
import { SubscriptionsSection } from "@/components/sections/SubscriptionsSection";
import { WeatherSection } from "@/components/sections/WeatherSection";
import { WidgetsSection } from "@/components/sections/WidgetsSection";
import { focusVisible, holdFocus, trapTab } from "@/lib/focus";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";

const SECTIONS: { id: ScreenSection; label: string; icon: LucideIcon; component: ComponentType }[] = [
    { id: "appearance", label: "Apariencia", icon: Pen, component: AppearanceSection },
    { id: "weather", label: "Clima", icon: Cloud, component: WeatherSection },
    { id: "calendar", label: "Calendario", icon: CalendarDays, component: CalendarSection },
    { id: "widgets", label: "Widgets", icon: LayoutDashboard, component: WidgetsSection },
    { id: "notifications", label: "Notificaciones", icon: Bell, component: NotificationsSection },
    { id: "subscriptions", label: "Suscripciones", icon: WalletCards, component: SubscriptionsSection },
    { id: "phone", label: "Teléfono", icon: Smartphone, component: PhoneSection },
    { id: "cloud", label: "Nube", icon: Globe, component: CloudSection },
    { id: "apps", label: "Apps", icon: AppWindow, component: AppsSection },
    { id: "taskbar", label: "Barra de tareas", icon: PanelBottom, component: TaskbarSection },
    { id: "gamemode", label: "Modo juego", icon: Gamepad2, component: GameModeSection },
    { id: "display", label: "Pantalla", icon: Monitor, component: DisplaySection },
    { id: "keyboard", label: "Teclado", icon: Keyboard, component: KeyboardSection },
];

export function ScreenPanel() {
    const isOpen = useScreenPanelStore((s) => s.isOpen);
    const close = useScreenPanelStore((s) => s.close);

    useEffect(() => {
        if (!isOpen) return;
        // Modal: mientras está abierta el dock retiene el foco del sistema, para que Escape y Tab
        // funcionen aunque se haya abierto con el ratón (la ventana no es focusable)
        const previous = document.activeElement as HTMLElement | null;
        holdFocus("settings", true);
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("keydown", onKey);
            holdFocus("settings", false);
            // De vuelta a lo que tenía el foco (p. ej. la píldora de Configuración en el modo teclado)
            if (previous && previous !== document.body && previous.isConnected) focusVisible(previous);
        };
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
    const ref = useRef<HTMLDivElement>(null);

    // Foco inicial en el diálogo: Tab lleva a las pestañas y Escape lo cierra
    useEffect(() => {
        const frame = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
        return () => cancelAnimationFrame(frame);
    }, []);

    const handleSelection = (keys: Set<Key> | "all") => {
        if (keys === "all") return;
        const [key] = keys;
        if (key) setSection(key as ScreenSection);
    };

    return (
        <motion.div
            ref={ref}
            data-interactive
            role="dialog"
            tabIndex={-1}
            // Tab no se escapa a las píldoras que quedan detrás
            onKeyDown={(e) => ref.current && trapTab(e.nativeEvent, ref.current)}
            aria-modal
            aria-labelledby="screen-panel-title"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
            style={{ width: 700, maxHeight: "min(800px, calc(100vh - 96px))" }}
            className={cn(
                // Colores del tema (pill-scope hace que HeroUI también los siga)
                "pill-scope relative flex flex-col overflow-hidden rounded-2xl outline-none border border-pill-fg/10 bg-(--panel-bg)",
                "text-pill-fg/80 shadow-2xl shadow-black/50 transition-colors duration-300"
            )}
        >
            <div className="flex flex-col gap-3 border-b border-pill-fg/5 p-4 pb-3">
                <div className="flex items-start justify-between">
                    <div>
                        <h2 id="screen-panel-title" className="text-lg font-bold text-pill-fg">Configuración</h2>
                        <small className="text-pill-fg/50">Ajusta la apariencia y el comportamiento de las islas del dock</small>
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

            <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent] [scrollbar-width:thin]">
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
