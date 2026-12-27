import {
    Accessibility, AppWindow, BadgeCheck, BatteryMedium, Bell, Bluetooth, Brush, Camera, CirclePlay, Clipboard, Clock, Code, Contrast, Cpu,
    Gamepad2, Globe, Grid2x2, HardDrive, History, Image, Info, Keyboard, KeyRound, Languages, LayoutDashboard, LayoutGrid, LifeBuoy, LocateFixed, Lock,
    Mail, MapPin, Mic, Monitor, MonitorSmartphone, Moon, MoonStar, Mouse, Network, Package, Palette, PanelBottom, Plane, Power, Printer,
    RadioTower, RefreshCw, Rocket, RotateCcw, Shield, ShieldCheck, ShieldEllipsis, Speech, SquarePlus, Touchpad, Trash2, Type, Usb, User,
    Volume2, Wifi, ZoomIn, type LucideIcon,
} from "lucide-react";
import type { SystemAction } from "@/types/search";

/** Una página de la Configuración de Windows */
export interface WindowsPage {
    id: string; // lo que va tras «ms-settings:»
    title: string;
    section: string; // dónde está en la Configuración de Windows
    icon: LucideIcon;
    keywords: string[];
}

/** Un comando de Windows: los que apagan o reinician piden confirmarlo */
export interface WindowsCommand {
    id: Exclude<SystemAction, `ms-settings:${string}`>;
    title: string;
    what: string; // qué hace, para la vista previa
    icon: LucideIcon;
    keywords: string[];
    confirm?: string;
    /** Solo abre algo (no toca el equipo): sin el color de aviso */
    plain?: boolean;
}

// Las páginas que más se buscan, con las palabras con que se buscan (en español y en inglés)
export const WINDOWS_PAGES: WindowsPage[] = [
    { id: "display", title: "Pantalla", section: "Sistema", icon: Monitor, keywords: ["monitor", "resolucion", "escala", "brillo", "hdr", "orientacion", "pantallas", "display"] },
    { id: "nightlight", title: "Luz nocturna", section: "Sistema › Pantalla", icon: MoonStar, keywords: ["luz azul", "filtro", "night light"] },
    { id: "display-advancedgraphics", title: "Gráficos", section: "Sistema › Pantalla", icon: Cpu, keywords: ["gpu", "tarjeta grafica", "rendimiento", "graphics"] },
    { id: "sound", title: "Sonido", section: "Sistema", icon: Volume2, keywords: ["audio", "volumen", "microfono", "altavoces", "bocinas", "auriculares", "salida", "entrada"] },
    { id: "notifications", title: "Notificaciones", section: "Sistema", icon: Bell, keywords: ["avisos", "banners", "notificaciones de windows"] },
    { id: "quiethours", title: "Asistente de concentración", section: "Sistema", icon: Moon, keywords: ["no molestar", "concentracion", "focus"] },
    { id: "powersleep", title: "Inicio/apagado y suspensión", section: "Sistema", icon: Power, keywords: ["energia", "suspender", "apagar pantalla", "power"] },
    { id: "batterysaver", title: "Batería", section: "Sistema", icon: BatteryMedium, keywords: ["ahorro de bateria", "battery"] },
    { id: "storagesense", title: "Almacenamiento", section: "Sistema", icon: HardDrive, keywords: ["disco", "espacio", "liberar espacio", "storage"] },
    { id: "multitasking", title: "Multitarea", section: "Sistema", icon: LayoutGrid, keywords: ["ajustar ventanas", "snap", "escritorios virtuales", "alt tab"] },
    { id: "clipboard", title: "Portapapeles de Windows", section: "Sistema", icon: Clipboard, keywords: ["historial", "win v", "clipboard"] },
    { id: "remotedesktop", title: "Escritorio remoto", section: "Sistema", icon: MonitorSmartphone, keywords: ["remote desktop", "rdp", "conexion remota"] },
    { id: "about", title: "Acerca de", section: "Sistema", icon: Info, keywords: ["informacion del sistema", "nombre del equipo", "especificaciones", "version de windows", "ram", "procesador"] },
    { id: "bluetooth", title: "Bluetooth y dispositivos", section: "Dispositivos", icon: Bluetooth, keywords: ["audifonos", "mouse", "raton", "teclado", "emparejar", "dispositivos"] },
    { id: "printers", title: "Impresoras y escáneres", section: "Dispositivos", icon: Printer, keywords: ["imprimir", "impresora", "escaner"] },
    { id: "mousetouchpad", title: "Mouse", section: "Dispositivos", icon: Mouse, keywords: ["raton", "puntero", "velocidad", "rueda", "botones"] },
    { id: "devices-touchpad", title: "Panel táctil", section: "Dispositivos", icon: Touchpad, keywords: ["touchpad", "gestos"] },
    { id: "typing", title: "Escritura", section: "Dispositivos", icon: Keyboard, keywords: ["teclado", "autocorreccion", "sugerencias"] },
    { id: "autoplay", title: "Reproducción automática", section: "Dispositivos", icon: CirclePlay, keywords: ["autoplay", "usb", "memoria"] },
    { id: "usb", title: "USB", section: "Dispositivos", icon: Usb, keywords: ["memoria usb", "puertos"] },
    { id: "network", title: "Red e Internet", section: "Red", icon: Network, keywords: ["internet", "conexion", "ethernet", "estado de la red", "ip"] },
    { id: "network-wifi", title: "Wi‑Fi", section: "Red e Internet", icon: Wifi, keywords: ["wifi", "redes inalambricas", "inalambrica"] },
    { id: "network-vpn", title: "VPN", section: "Red e Internet", icon: ShieldEllipsis, keywords: ["vpn", "red privada"] },
    { id: "network-proxy", title: "Proxy", section: "Red e Internet", icon: Globe, keywords: ["proxy"] },
    { id: "network-airplanemode", title: "Modo avión", section: "Red e Internet", icon: Plane, keywords: ["avion", "airplane"] },
    { id: "network-mobilehotspot", title: "Zona con cobertura inalámbrica móvil", section: "Red e Internet", icon: RadioTower, keywords: ["hotspot", "compartir internet", "punto de acceso"] },
    { id: "personalization-background", title: "Fondo de escritorio", section: "Personalización", icon: Image, keywords: ["fondo", "wallpaper", "imagen de fondo"] },
    { id: "colors", title: "Colores", section: "Personalización", icon: Palette, keywords: ["tema", "modo oscuro", "modo claro", "acento", "dark mode"] },
    { id: "themes", title: "Temas", section: "Personalización", icon: Brush, keywords: ["tema de windows", "cursores", "iconos del escritorio"] },
    { id: "lockscreen", title: "Pantalla de bloqueo", section: "Personalización", icon: Lock, keywords: ["bloqueo", "lock screen"] },
    { id: "personalization-start", title: "Inicio", section: "Personalización", icon: LayoutDashboard, keywords: ["menu inicio", "start"] },
    { id: "taskbar", title: "Barra de tareas", section: "Personalización", icon: PanelBottom, keywords: ["barra de tareas de windows", "taskbar"] },
    { id: "fonts", title: "Fuentes", section: "Personalización", icon: Type, keywords: ["tipografias", "letras", "fonts"] },
    { id: "appsfeatures", title: "Aplicaciones instaladas", section: "Aplicaciones", icon: Package, keywords: ["desinstalar", "programas", "apps", "quitar"] },
    { id: "defaultapps", title: "Aplicaciones predeterminadas", section: "Aplicaciones", icon: AppWindow, keywords: ["abrir con", "navegador predeterminado", "default"] },
    { id: "startupapps", title: "Aplicaciones de inicio", section: "Aplicaciones", icon: Rocket, keywords: ["arranque", "iniciar con windows", "startup"] },
    { id: "optionalfeatures", title: "Características opcionales", section: "Aplicaciones", icon: SquarePlus, keywords: ["caracteristicas", "features"] },
    { id: "yourinfo", title: "Tu información", section: "Cuentas", icon: User, keywords: ["cuenta", "perfil", "foto de perfil"] },
    { id: "signinoptions", title: "Opciones de inicio de sesión", section: "Cuentas", icon: KeyRound, keywords: ["pin", "contrasena", "windows hello", "huella", "password"] },
    { id: "emailandaccounts", title: "Correo y cuentas", section: "Cuentas", icon: Mail, keywords: ["email", "cuentas"] },
    { id: "dateandtime", title: "Fecha y hora", section: "Hora e idioma", icon: Clock, keywords: ["hora", "zona horaria", "reloj", "fecha"] },
    { id: "regionlanguage", title: "Idioma y región", section: "Hora e idioma", icon: Languages, keywords: ["idioma", "region", "formato", "language"] },
    { id: "speech", title: "Voz", section: "Hora e idioma", icon: Mic, keywords: ["reconocimiento de voz", "speech"] },
    { id: "gaming-gamebar", title: "Xbox Game Bar", section: "Juegos", icon: Gamepad2, keywords: ["game bar", "grabar", "capturas", "xbox"] },
    { id: "gaming-gamemode", title: "Modo de juego de Windows", section: "Juegos", icon: Gamepad2, keywords: ["game mode", "juegos"] },
    { id: "easeofaccess-display", title: "Tamaño del texto", section: "Accesibilidad", icon: Accessibility, keywords: ["letra", "texto grande", "accesibilidad"] },
    { id: "easeofaccess-magnifier", title: "Lupa", section: "Accesibilidad", icon: ZoomIn, keywords: ["magnifier", "zoom", "ampliar"] },
    { id: "easeofaccess-narrator", title: "Narrador", section: "Accesibilidad", icon: Speech, keywords: ["narrator", "lector de pantalla"] },
    { id: "easeofaccess-highcontrast", title: "Temas de contraste", section: "Accesibilidad", icon: Contrast, keywords: ["alto contraste", "contrast"] },
    { id: "privacy", title: "Privacidad y seguridad", section: "Privacidad", icon: Shield, keywords: ["permisos", "privacy"] },
    { id: "privacy-webcam", title: "Cámara", section: "Privacidad y seguridad", icon: Camera, keywords: ["webcam", "permisos de la camara"] },
    { id: "privacy-microphone", title: "Micrófono", section: "Privacidad y seguridad", icon: Mic, keywords: ["permisos del microfono", "mic"] },
    { id: "privacy-location", title: "Ubicación", section: "Privacidad y seguridad", icon: MapPin, keywords: ["gps", "location", "localizacion"] },
    { id: "windowsdefender", title: "Seguridad de Windows", section: "Privacidad y seguridad", icon: ShieldCheck, keywords: ["antivirus", "defender", "firewall", "virus"] },
    { id: "findmydevice", title: "Buscar mi dispositivo", section: "Privacidad y seguridad", icon: LocateFixed, keywords: ["perdido", "find my device"] },
    { id: "windowsupdate", title: "Windows Update", section: "Windows Update", icon: RefreshCw, keywords: ["actualizar", "actualizaciones", "update", "parches"] },
    { id: "windowsupdate-history", title: "Historial de actualizaciones", section: "Windows Update", icon: History, keywords: ["actualizaciones instaladas", "update history"] },
    { id: "recovery", title: "Recuperación", section: "Sistema", icon: LifeBuoy, keywords: ["restablecer", "inicio avanzado", "reset", "recovery"] },
    { id: "activation", title: "Activación", section: "Sistema", icon: BadgeCheck, keywords: ["licencia", "clave de producto", "activar windows"] },
    { id: "developers", title: "Para programadores", section: "Sistema", icon: Code, keywords: ["modo de desarrollador", "developer mode"] },
];

export const WINDOWS_COMMANDS: WindowsCommand[] = [
    { id: "lock", title: "Bloquear el equipo", what: "Como Win + L", icon: Lock, keywords: ["bloquear", "lock", "bloquear pantalla"] },
    { id: "sleep", title: "Suspender", what: "El equipo entra en suspensión", icon: Moon, keywords: ["dormir", "sleep", "suspension"] },
    { id: "restart", title: "Reiniciar", what: "Cierra todo y reinicia el equipo", icon: RotateCcw, keywords: ["reboot", "reiniciar el equipo", "restart"], confirm: "Pulsa ↵ otra vez para reiniciar" },
    { id: "shutdown", title: "Apagar", what: "Cierra todo y apaga el equipo", icon: Power, keywords: ["shutdown", "apagar el equipo", "apagar la pc"], confirm: "Pulsa ↵ otra vez para apagar" },
    { id: "empty-bin", title: "Vaciar la papelera", what: "Windows te pide confirmarlo", icon: Trash2, keywords: ["papelera de reciclaje", "reciclaje", "borrar", "recycle bin"] },
    // Con la tecla Windows y el botón Inicio para este buscador, el menú Inicio de siempre sigue a mano
    { id: "start-menu", title: "Menú Inicio de Windows", what: "El de Windows, como Ctrl + Esc", icon: Grid2x2, keywords: ["inicio", "menu inicio", "start", "start menu", "windows"], plain: true },
];
