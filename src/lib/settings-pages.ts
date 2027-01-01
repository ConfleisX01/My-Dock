import {
    Bell, BotMessageSquare, BrainCircuit, CalendarDays, ClipboardList, Cloud, createLucideIcon, Globe, Keyboard, LayoutDashboard, Lightbulb, Monitor, MonitorPause, Moon,
    Package, PanelBottom, PanelTop, Pen, Power, Search, Smartphone, Sparkles, Wallet, WalletCards, type LucideIcon,
} from "lucide-react";
import type { ScreenSection } from "@/stores/screen-panel.store";

/** Dos píldoras apiladas, como las de la barra del dock */
export const PillsIcon = createLucideIcon("Pills", [
    ["path", { d: "M5 4h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6z", key: "top" }],
    ["path", { d: "M5 14h7a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6z", key: "bottom" }],
]);

export interface SettingsPage {
    id: ScreenSection;
    label: string;
    description: string;
    icon: LucideIcon;
    /** Para el buscador del menú y la paleta: lo que hay dentro de la página */
    keywords: string[];
    /** Página nueva (o que junta ajustes de otras): lleva «Nueva» hasta que la visitas */
    isNew?: boolean;
}

export interface SettingsGroup {
    title: string;
    pages: SettingsPage[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
    {
        title: "General",
        pages: [
            { id: "startup", label: "Inicio y actualizaciones", description: "Arrancar con Windows y buscar versiones nuevas", icon: Power, keywords: ["iniciar con windows", "arranque", "actualizar", "version", "update"], isNew: true },
            { id: "display", label: "Pantalla", description: "En qué monitor vive el dock y qué hace si cambian las pantallas", icon: Monitor, keywords: ["monitor", "pantallas", "desconecta", "reconectar"] },
            { id: "keyboard", label: "Teclado", description: "Atajos globales y teclas con el dock enfocado", icon: Keyboard, keywords: ["atajos", "shortcuts", "teclas", "win+1", "combinacion"] },
            { id: "search", label: "Buscador", description: "La tecla Windows, qué busca y en qué carpetas", icon: Search, keywords: ["buscar", "tecla windows", "win+s", "inicio", "archivos", "carpetas", "indice", "programas"], isNew: true },
        ],
    },
    {
        title: "Aspecto",
        pages: [
            { id: "appearance", label: "Apariencia", description: "Temas, colores, cristal líquido y movimiento", icon: Pen, keywords: ["tema", "colores", "acento", "degradado", "cristal", "vidrio", "esmerilado", "fondo de pantalla", "portada", "animaciones"] },
            { id: "pills", label: "Píldoras", description: "Qué píldoras se ven, en qué lado y cómo se portan al abrir una", icon: PillsIcon, keywords: ["widgets", "orden", "izquierda", "derecha", "ocultar", "cerrar sola", "compacto", "vista previa"] },
            { id: "bar", label: "Barra de apps", description: "Apps fijadas, aspecto, posición y usarla como barra de tareas", icon: PanelBottom, keywords: ["apps", "fijar", "lupa", "barra de tareas", "notch", "bandeja", "reloj", "monitor", "boton de inicio"], isNew: true },
            { id: "topbar", label: "Barra superior", description: "La franja de arriba del monitor, como la de Ubuntu: reloj, módulos y ajustes rápidos", icon: PanelTop, keywords: ["ubuntu", "gnome", "linux", "actividades", "escritorios virtuales", "reloj", "calendario", "volumen", "red", "wifi", "bluetooth", "modo oscuro", "apagar", "teclado", "cpu", "memoria", "barra de arriba"], isNew: true },
        ],
    },
    {
        title: "Avisos",
        pages: [
            { id: "notifications", label: "Notificaciones", description: "Aviso emergente, sonido, lista y reglas por app", icon: Bell, keywords: ["sonido", "reglas", "banner", "volumen", "prioridad", "windows"] },
            { id: "ai-notifications", label: "Avisos de IA", description: "Las sugerencias de tu IA local en una tarjeta: cuáles salen y probarlas", icon: BotMessageSquare, keywords: ["ia", "inteligencia artificial", "ollama", "sugerencias", "avisos", "tarjetas", "notify", "llm", "modelo", "prioridad", "horas de silencio"], isNew: true },
            { id: "cards", label: "Tarjetas del centro", description: "La tarjeta grande del centro: banco y suscripciones", icon: WalletCards, keywords: ["suscripciones", "cobros", "banco", "nu", "klar", "gmail", "correo", "netflix"], isNew: true },
            { id: "packages", label: "Paquetes", description: "Tus compras de Mercado Libre y Amazon, desde el correo; WhatsApp y la app las ponen al día", icon: Package, keywords: ["mercado libre", "amazon", "envios", "entregas", "pedidos", "compras", "paqueteria", "gmail", "correo", "whatsapp", "repartidor", "push", "avisos de la app", "telefono", "camara", "xvr", "dahua", "cctv", "puerta", "mapa", "ubicacion", "seguimiento", "sesion", "enlace", "actualizar", "lista de compras"], isNew: true },
            { id: "expenses", label: "Gastos", description: "Lo que gastas con Nu, Klar y en efectivo: el mes, categorías y presupuestos", icon: Wallet, keywords: ["control de gastos", "presupuesto", "dinero", "finanzas", "banco", "nu", "klar", "efectivo", "categorias", "ahorro", "ingresos", "csv", "excel"], isNew: true },
            { id: "focus", label: "Concentración", description: "No molestar, Pomodoro y Modo juego en un solo lugar", icon: Moon, keywords: ["no molestar", "dnd", "pomodoro", "temporizador", "modo juego", "juegos", "descanso"], isNew: true },
            { id: "activities", label: "Actividades en vivo", description: "Avisos breves del sistema en la isla central", icon: Sparkles, keywords: ["isla", "cancion", "volumen", "auriculares", "bateria", "microfono", "camara"], isNew: true },
        ],
    },
    {
        title: "Widgets",
        pages: [
            { id: "desktop", label: "Widgets del escritorio", description: "Tus paquetes y tus finanzas en el monitor principal, sobre el fondo de pantalla", icon: LayoutDashboard, keywords: ["escritorio", "monitor principal", "paquetes", "finanzas", "gastos", "presupuesto", "cobros", "cuadros", "esquina", "cristal", "pildoras", "fondo de pantalla"], isNew: true },
            { id: "screensaver", label: "Salvapantallas", description: "El reloj en grande sobre el fondo esmerilado, tras un rato sin usar el equipo", icon: MonitorPause, keywords: ["protector de pantalla", "reloj", "inactividad", "win+l", "bloquear", "linux", "gnome", "esmerilado", "procesos", "ausente"], isNew: true },
            { id: "weather", label: "Clima", description: "Ciudad, unidades y pronóstico", icon: Cloud, keywords: ["ciudad", "ubicacion", "unidades", "temperatura", "viento"] },
            { id: "calendar", label: "Calendario", description: "Tus calendarios iCal y avisos antes de cada evento", icon: CalendarDays, keywords: ["google", "outlook", "ical", "eventos", "suscripcion"] },
            { id: "clipboard", label: "Portapapeles", description: "Historial de lo que copias", icon: ClipboardList, keywords: ["copiado", "historial", "pegar"], isNew: true },
            { id: "hue", label: "Foco Hue", description: "El foco Hue por Bluetooth", icon: Lightbulb, keywords: ["luz", "bluetooth", "philips", "escenas"], isNew: true },
        ],
    },
    {
        title: "Conexiones",
        pages: [
            { id: "phone", label: "Teléfono", description: "Archivos, textos, botonera y avisos por la red local", icon: Smartphone, keywords: ["movil", "compartir", "qr", "token", "archivos", "botones", "deck"] },
            { id: "ai-api", label: "IA local", description: "Tu script de Python con Ollama (el botón de la barra superior) y la API de solo lectura para que la IA entienda el dock", icon: BrainCircuit, keywords: ["ia", "inteligencia artificial", "ollama", "llm", "api", "json", "token", "localhost", "estado", "sugerencias", "modelo", "python", "script", "prompt", "instrucciones", "programador de tareas", "qwen"], isNew: true },
            { id: "cloud", label: "Nube y cuenta", description: "Supabase, tu usuario y la sincronización", icon: Globe, keywords: ["supabase", "usuario", "internet", "sincronizar"] },
        ],
    },
];

export const SETTINGS_PAGES: SettingsPage[] = SETTINGS_GROUPS.flatMap((g) => g.pages);

export const settingsPage = (id: ScreenSection): SettingsPage => SETTINGS_PAGES.find((p) => p.id === id) ?? SETTINGS_PAGES[0];

export const settingsGroupOf = (id: ScreenSection): string => SETTINGS_GROUPS.find((g) => g.pages.some((p) => p.id === id))?.title ?? "";

/** Sin tildes ni mayúsculas, para buscar «configuracion» y encontrar «Configuración» */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function matchesPage(page: SettingsPage, query: string): boolean {
    const q = fold(query.trim());
    if (!q) return true;
    return [page.label, page.description, ...page.keywords].some((t) => fold(t).includes(q));
}
