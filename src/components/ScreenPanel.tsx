import { useEffect, useRef, useState, type ComponentType, type Key } from "react";
import { AnimatePresence } from "motion/react";
import * as motion from "motion/react-client";
import { CloseButton, Header, Kbd, ListBox, SearchField } from "@heroui/react";
import { Copy, Minus, Square, X } from "lucide-react";
import { cn } from "cn";
import { ActivitiesSection } from "@/components/sections/ActivitiesSection";
import { AiApiSection } from "@/components/sections/AiApiSection";
import { AiNotificationsSection } from "@/components/sections/AiNotificationsSection";
import { AppearanceSection } from "@/components/sections/AppearanceSection";
import { BarSection } from "@/components/sections/BarSection";
import { CalendarSection } from "@/components/sections/CalendarSection";
import { ClipboardSection } from "@/components/sections/ClipboardSection";
import { CloudSection } from "@/components/sections/CloudSection";
import { DesktopWidgetsSection } from "@/components/sections/DesktopWidgetsSection";
import { DisplaySection } from "@/components/sections/DisplaySection";
import { ExpensesSection } from "@/components/sections/ExpensesSection";
import { FocusSection } from "@/components/sections/FocusSection";
import { HueSection } from "@/components/sections/HueSection";
import { KeyboardSection } from "@/components/sections/KeyboardSection";
import { NotificationsSection } from "@/components/sections/NotificationsSection";
import { PackagesSection } from "@/components/sections/PackagesSection";
import { PhoneSection } from "@/components/sections/PhoneSection";
import { PillsSection } from "@/components/sections/PillsSection";
import { ScreensaverSection } from "@/components/sections/ScreensaverSection";
import { SearchSection } from "@/components/sections/SearchSection";
import { MovedHints, PageActionsSlot } from "@/components/sections/settings-context";
import { StartupSection } from "@/components/sections/StartupSection";
import { SubscriptionsSection } from "@/components/sections/SubscriptionsSection";
import { TopBarSection } from "@/components/sections/TopBarSection";
import { WeatherSection } from "@/components/sections/WeatherSection";
import { focusVisible, holdFocus, trapTab } from "@/lib/focus";
import { matchesPage, settingsGroupOf, settingsPage, SETTINGS_GROUPS } from "@/lib/settings-pages";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { useUpdaterStore } from "@/stores/updater.store";

const PAGES: Record<ScreenSection, ComponentType> = {
    startup: StartupSection,
    display: DisplaySection,
    keyboard: KeyboardSection,
    search: SearchSection,
    appearance: AppearanceSection,
    pills: PillsSection,
    bar: BarSection,
    topbar: TopBarSection,
    notifications: NotificationsSection,
    cards: SubscriptionsSection,
    "ai-notifications": AiNotificationsSection,
    packages: PackagesSection,
    expenses: ExpensesSection,
    focus: FocusSection,
    activities: ActivitiesSection,
    desktop: DesktopWidgetsSection,
    screensaver: ScreensaverSection,
    weather: WeatherSection,
    calendar: CalendarSection,
    clipboard: ClipboardSection,
    hue: HueSection,
    phone: PhoneSection,
    cloud: CloudSection,
    "ai-api": AiApiSection,
};

// Páginas ya visitadas desde la reorganización: dejan de llevar «Nueva» y «Antes en…»
const SEEN_KEY = "my-dock:settings-seen";

function readSeen(): Set<string> {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
        return new Set(Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : []);
    } catch {
        return new Set();
    }
}

function markSeen(section: ScreenSection) {
    try {
        const seen = readSeen();
        if (seen.has(section)) return;
        seen.add(section);
        localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
    } catch {
        // Sin almacenamiento: los avisos siguen saliendo, nada más
    }
}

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

const windowButton = "flex size-8 items-center justify-center rounded-lg text-pill-fg/55 transition-colors hover:bg-pill-fg/10 hover:text-pill-fg";

/** Los botones de la ventana de Configuración, que no tiene marco (src-tauri/src/settings_window.rs) */
function WindowControls({ onClose }: { onClose: () => void }) {
    const api = window.dockApi?.settings;
    const [maximized, setMaximized] = useState(false);
    useEffect(() => api?.onMaximized((value) => setMaximized(value)), [api]);
    return (
        <div className="flex items-center gap-0.5">
            <button type="button" aria-label="Minimizar" onClick={() => void api?.minimize().catch(() => undefined)} className={windowButton}>
                <Minus className="size-4" />
            </button>
            <button type="button" aria-label={maximized ? "Restaurar" : "Maximizar"} onClick={() => void api?.toggleMaximize().catch(() => undefined)} className={windowButton}>
                {maximized ? <Copy className="size-3.5 -scale-x-100" /> : <Square className="size-3.5" />}
            </button>
            <button type="button" aria-label="Cerrar configuración" onClick={onClose} className={cn(windowButton, "hover:bg-red-500/85 hover:text-white")}>
                <X className="size-4" />
            </button>
        </div>
    );
}

/**
 * La configuración: el menú de páginas y la página. Como diálogo encima del dock (en el navegador)
 * o, `windowed`, ocupando su propia ventana sin marco (src/settings/SettingsApp.tsx): se arrastra
 * desde el título de arriba a la izquierda o desde la cabecera de la página
 */
export function SettingsDialog({ onClose, windowed = false }: { onClose: () => void; windowed?: boolean }) {
    const section = useScreenPanelStore((s) => s.section);
    const setSection = useScreenPanelStore((s) => s.setSection);
    const version = useUpdaterStore((s) => s.state?.current);
    const Active = PAGES[section] ?? PAGES.appearance;
    const page = settingsPage(section);
    const ref = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState("");
    // Hueco de la cabecera donde cada página pone sus botones (ver PageActions)
    const [actions, setActions] = useState<HTMLDivElement | null>(null);
    // Lo visto antes de abrir: «Antes en…» se queda toda esta vez en la página; «Nueva», hasta entrar
    const [seenAtOpen] = useState(readSeen);
    const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set([section]));
    if (!visited.has(section)) setVisited(new Set(visited).add(section));

    // Foco inicial en el diálogo: Tab lleva al buscador y Escape lo cierra
    useEffect(() => {
        const frame = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
        return () => cancelAnimationFrame(frame);
    }, []);

    useEffect(() => markSeen(section), [section]);

    // Ctrl+K: al buscador, desde cualquier parte del diálogo
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.key.toLowerCase() !== "k") return;
            e.preventDefault();
            search.current?.focus();
            search.current?.select();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    // Sin marco, la ventana se mueve desde aquí (lo que se pulsa dentro, como los botones, no la mueve)
    const drag = windowed ? { "data-tauri-drag-region": "deep" } : {};
    const groups = SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => matchesPage(p, query)) })).filter((g) => g.pages.length > 0);
    const first = groups[0]?.pages[0];

    const handleSelection = (keys: Set<Key> | "all") => {
        if (keys === "all") return;
        const [key] = keys;
        if (key) setSection(key as ScreenSection);
    };

    return (
        <motion.div
            ref={ref}
            data-interactive
            role={windowed ? undefined : "dialog"}
            tabIndex={-1}
            // Tab no se escapa a las píldoras que quedan detrás
            onKeyDown={(e) => !windowed && ref.current && trapTab(e.nativeEvent, ref.current)}
            aria-modal={windowed ? undefined : true}
            aria-labelledby="screen-panel-title"
            initial={windowed ? false : { opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
            style={windowed ? { width: "100vw", height: "100vh" } : { width: "min(960px, calc(100vw - 48px))", height: "min(860px, calc(100vh - 96px))" }}
            className={cn(
                // Colores del tema (pill-scope hace que HeroUI también los siga)
                // frost-panel: con Vidrio Esmerilado, el fondo de pantalla desenfocado (index.css)
                "pill-scope frost-panel relative flex overflow-hidden outline-none bg-(--panel-bg) text-pill-fg/80 transition-colors duration-300",
                !windowed && "rounded-2xl border border-pill-fg/10 shadow-2xl shadow-black/50"
            )}
        >
            <nav
                aria-label="Secciones de configuración"
                className="flex w-63 shrink-0 flex-col gap-3.5 overflow-y-auto border-r border-pill-fg/5 bg-pill-fg/[0.02] px-3 py-4.5 [scrollbar-width:none]"
            >
                <div {...drag} className="px-1.5">
                    <h2 id="screen-panel-title" className="text-[17px] font-bold text-pill-fg">Configuración</h2>
                    {version && <p className="mt-0.5 text-[11px] text-pill-fg/50">Versión {version}</p>}
                </div>

                <SearchField
                    aria-label="Buscar ajuste"
                    value={query}
                    onChange={setQuery}
                    // Enter: a la primera página que coincide
                    onSubmit={() => first && setSection(first.id)}
                    fullWidth
                >
                    <SearchField.Group className="h-8.5 rounded-[10px] bg-pill-fg/[0.07]">
                        <SearchField.SearchIcon className="size-3.5 text-pill-fg/60" />
                        <SearchField.Input ref={search} placeholder="Buscar ajuste" className="w-auto min-w-0 flex-1 text-xs placeholder:text-pill-fg/45" />
                        {query ? (
                            <SearchField.ClearButton />
                        ) : (
                            <Kbd className="mr-2 h-4.5 shrink-0 gap-1 rounded-[5px] border border-pill-fg/15 bg-transparent px-1.5 text-[10px] text-pill-fg/50 shadow-none">
                                <span>Ctrl</span>
                                <span>K</span>
                            </Kbd>
                        )}
                    </SearchField.Group>
                </SearchField>

                {groups.length === 0 ? (
                    <p className="px-2 py-6 text-center text-[11px] text-pill-fg/45">Ningún ajuste coincide con «{query.trim()}»</p>
                ) : (
                    <ListBox
                        aria-label="Páginas de configuración"
                        selectionMode="single"
                        selectionBehavior="replace"
                        disallowEmptySelection
                        selectedKeys={[section]}
                        onSelectionChange={handleSelection}
                        className="flex flex-col gap-3.5 p-0 [&>*+*]:mt-0"
                    >
                        {groups.map((group) => (
                            <ListBox.Section key={group.title} className="gap-px">
                                <Header className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-pill-fg/50">{group.title}</Header>
                                {group.pages.map(({ id, label, icon: Icon, isNew }) => (
                                    <ListBox.Item
                                        key={id}
                                        id={id}
                                        textValue={label}
                                        className={cn(
                                            "min-h-7.5 gap-2.5 rounded-lg px-2 py-0 text-[12.5px] text-pill-fg/80",
                                            "data-[hovered=true]:bg-pill-fg/5 data-[selected=true]:bg-pill-accent/15 data-[selected=true]:text-pill-fg"
                                        )}
                                    >
                                        {({ isSelected }) => (
                                            <>
                                                <Icon className={cn("size-3.75 shrink-0", isSelected ? "text-pill-accent" : "text-pill-fg/60")} />
                                                <span className="min-w-0 flex-1 truncate">{label}</span>
                                                {isNew && !seenAtOpen.has(id) && !visited.has(id) && (
                                                    <span className="text-[9.5px] font-semibold text-pill-accent">Nueva</span>
                                                )}
                                            </>
                                        )}
                                    </ListBox.Item>
                                ))}
                            </ListBox.Section>
                        ))}
                    </ListBox>
                )}
            </nav>

            <main className="flex min-w-0 flex-1 flex-col">
                <header {...drag} className="flex items-start justify-between gap-4 px-7 pb-4 pt-5.5">
                    <div className="min-w-0">
                        <p className="text-[11px] text-pill-fg/50">{settingsGroupOf(section)}</p>
                        <h3 className="mt-0.5 text-xl font-semibold text-pill-fg">{page.label}</h3>
                        <p className="mt-1 text-[12.5px] text-pill-fg/60">{page.description}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <div ref={setActions} className="flex items-center gap-1.5 empty:hidden" />
                        {windowed ? <WindowControls onClose={onClose} /> : <CloseButton aria-label="Cerrar configuración" onPress={onClose} />}
                    </div>
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7 [scrollbar-color:color-mix(in_srgb,var(--pill-fg)_20%,transparent)_transparent] [scrollbar-width:thin]">
                    <PageActionsSlot.Provider value={actions}>
                        <MovedHints.Provider value={!seenAtOpen.has(section)}>
                            <motion.div
                                key={section}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.18 }}
                            >
                                <Active />
                            </motion.div>
                        </MovedHints.Provider>
                    </PageActionsSlot.Provider>
                </div>
            </main>
        </motion.div>
    );
}
