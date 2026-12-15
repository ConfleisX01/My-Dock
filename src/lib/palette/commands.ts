import {
    AppWindow, Bell, CalendarDays, ClipboardList, Clock, Cloud, Component, Eraser, Gamepad2, Globe, Keyboard, LayoutDashboard,
    Moon, Monitor, Music, Palette, Pause, Pen, Play, Settings, SkipBack, SkipForward, Square, Timer, Volume2, VolumeX,
    type LucideIcon, Activity, Sun, Calculator, Clipboard, AlarmClock, ListTodo, PackagePlus, StickyNote,
} from "lucide-react";
import { DND_OPTIONS, endDnd, startDnd } from "@/lib/dnd";
import { runShortcut } from "@/lib/keyboard-mode";
import { PRESETS, SYSTEM_PRESET_ID } from "@/lib/themes";
import { pauseTimer, resumeTimer, startPomodoro, startTimer, stopTimer, TIMER_PRESETS_MIN } from "@/lib/timer";
import { pasteClip } from "@/lib/clipboard";
import { agenda } from "@/lib/calendar/agenda";
import { useCalendarViewStore } from "@/stores/calendar-view.store";
import { useClipboardStore } from "@/stores/clipboard.store";
import { useClockStore, useStopwatchStore, type ClockTab } from "@/stores/clock.store";
import { noteParts, useNotesStore } from "@/stores/notes.store";
import { useProductivityStore } from "@/stores/productivity.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import { useDndStore } from "@/stores/dnd.store";
import { useMediaStore } from "@/stores/media.store";
import { useNotificationStore } from "@/stores/notification.store";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { useSettingsStore } from "@/stores/settings.store";
import { useThemeStore } from "@/stores/theme.store";
import { useTimerStore } from "@/stores/timer.store";
import type { InstalledApp, PinnedApp } from "@/types/apps";
import { STORE_LABEL, type Game } from "@/types/games";

export type CommandKind = "action" | "pill" | "setting" | "app" | "game" | "clip" | "note" | "event" | "calc" | "web";

export const KIND_LABEL: Record<CommandKind, string> = {
    action: "Acción",
    pill: "Píldora",
    setting: "Configuración",
    app: "App",
    game: "Juego",
    clip: "Portapapeles",
    calc: "Calculadora",
    note: "Nota",
    event: "Evento",
    web: "Web",
};

export interface PaletteCommand {
    id: string; // estable: con él se recuerda el uso
    kind: CommandKind;
    title: string;
    subtitle?: string;
    keywords?: string[]; // otras formas de buscarlo
    icon?: LucideIcon;
    image?: string; // icono real (apps)
    run: () => void | Promise<unknown>;
}

const media = (command: Parameters<NonNullable<Window["dockApi"]>["mediaCommand"]>[0]) => () => window.dockApi?.mediaCommand(command);

// ---------------------------------------------------------------------------
// Acciones del dock (dependen del estado: solo se ofrece lo que tiene sentido ahora)
// ---------------------------------------------------------------------------

const PILLS: { id: string; title: string; icon: LucideIcon; keywords: string[] }[] = [
    { id: "notifications", title: "Notificaciones", icon: Bell, keywords: ["avisos", "mensajes"] },
    { id: "player", title: "Música", icon: Music, keywords: ["reproductor", "cancion", "spotify"] },
    { id: "launcher", title: "Juegos", icon: Gamepad2, keywords: ["steam", "lanzador"] },
    { id: "productivity", title: "Productividad", icon: Component, keywords: ["tareas", "todo", "notas"] },
    { id: "weather", title: "Clima", icon: Cloud, keywords: ["tiempo", "pronostico", "temperatura"] },
    { id: "calendar", title: "Calendario", icon: CalendarDays, keywords: ["fecha", "mes"] },
    { id: "clock", title: "Reloj", icon: Clock, keywords: ["hora"] },
    { id: "system", title: "Monitor del sistema", icon: Activity, keywords: ["cpu", "memoria", "ram", "gpu", "red", "rendimiento"] },
    { id: "clipboard", title: "Portapapeles", icon: ClipboardList, keywords: ["copiado", "historial", "pegar"] },
];

const SETTINGS: { id: ScreenSection; title: string; icon: LucideIcon; keywords: string[] }[] = [
    { id: "appearance", title: "Apariencia", icon: Pen, keywords: ["tema", "colores", "acento"] },
    { id: "weather", title: "Clima", icon: Cloud, keywords: ["ciudad", "ubicacion", "unidades"] },
    { id: "calendar", title: "Calendario", icon: CalendarDays, keywords: ["google", "outlook", "ical", "eventos", "suscripcion"] },
    { id: "widgets", title: "Widgets", icon: LayoutDashboard, keywords: ["pildoras", "pomodoro", "actividades", "comportamiento"] },
    { id: "notifications", title: "Notificaciones", icon: Bell, keywords: ["sonido", "no molestar", "reglas"] },
    { id: "apps", title: "Apps", icon: AppWindow, keywords: ["barra", "fijar", "lupa"] },
    { id: "display", title: "Pantalla", icon: Monitor, keywords: ["monitor", "inicio con windows"] },
    { id: "keyboard", title: "Teclado", icon: Keyboard, keywords: ["atajos", "shortcuts", "teclas"] },
];

function dockActions(): PaletteCommand[] {
    const out: PaletteCommand[] = [];

    for (const pill of PILLS) {
        out.push({
            id: `pill:${pill.id}`,
            kind: "pill",
            title: `Abrir ${pill.title.toLowerCase()}`,
            keywords: [pill.title, ...pill.keywords],
            icon: pill.icon,
            run: () => runShortcut(pill.id as never), // la abre con el foco dentro, como su atajo
        });
    }

    for (const section of SETTINGS) {
        out.push({
            id: `settings:${section.id}`,
            kind: "setting",
            title: `Configuración: ${section.title}`,
            keywords: [section.title, "ajustes", ...section.keywords],
            icon: section.icon,
            run: () => useScreenPanelStore.getState().open(section.id),
        });
    }

    // No molestar
    if (useDndStore.getState().active) {
        out.push({ id: "dnd:off", kind: "action", title: "Desactivar No molestar", keywords: ["dnd", "avisos", "silencio"], icon: Bell, run: () => endDnd() });
    } else {
        for (const option of DND_OPTIONS) {
            out.push({
                id: `dnd:${option.label}`,
                kind: "action",
                title: `No molestar: ${option.label.toLowerCase()}`,
                keywords: ["dnd", "silencio", "concentracion", "silenciar avisos"],
                icon: Moon,
                run: () => startDnd(option.value),
            });
        }
    }

    // Temporizador
    const timer = useTimerStore.getState();
    if (timer.status === "running") {
        out.push({ id: "timer:pause", kind: "action", title: "Pausar el temporizador", keywords: ["pomodoro"], icon: Pause, run: pauseTimer });
    }
    if (timer.status === "paused") {
        out.push({ id: "timer:resume", kind: "action", title: "Reanudar el temporizador", keywords: ["pomodoro"], icon: Play, run: resumeTimer });
    }
    if (timer.status !== "idle") {
        out.push({ id: "timer:stop", kind: "action", title: "Detener el temporizador", keywords: ["pomodoro", "parar"], icon: Square, run: stopTimer });
    }
    const focusMin = useSettingsStore.getState().timer.focusMin;
    out.push({ id: "timer:pomodoro", kind: "action", title: `Empezar un pomodoro (${focusMin} min)`, keywords: ["concentracion", "temporizador", "foco"], icon: Timer, run: startPomodoro });
    for (const minutes of TIMER_PRESETS_MIN) {
        out.push({
            id: `timer:${minutes}`,
            kind: "action",
            title: `Temporizador de ${minutes} min`,
            keywords: ["cuenta atras", "alarma", `${minutes} minutos`],
            icon: Timer,
            run: () => startTimer(minutes),
        });
    }

    // Música
    const track = useMediaStore.getState().track;
    if (track) {
        const playing = useMediaStore.getState().isPlaying;
        out.push({ id: "media:toggle", kind: "action", title: playing ? "Pausar la música" : "Reproducir la música", subtitle: track.title, keywords: ["play", "pausa", "cancion"], icon: playing ? Pause : Play, run: media("toggle") });
        if (track.canNext) out.push({ id: "media:next", kind: "action", title: "Siguiente canción", subtitle: track.title, keywords: ["next", "saltar"], icon: SkipForward, run: media("next") });
        if (track.canPrevious) out.push({ id: "media:previous", kind: "action", title: "Canción anterior", keywords: ["previous", "atras"], icon: SkipBack, run: media("previous") });
    }
    out.push({ id: "media:mute", kind: "action", title: "Silenciar o activar el sonido", keywords: ["mute", "volumen", "mudo"], icon: VolumeX, run: media("mute") });
    out.push({ id: "media:volume-up", kind: "action", title: "Subir el volumen", keywords: ["volumen", "mas alto"], icon: Volume2, run: media("volume +10") });
    out.push({ id: "media:volume-down", kind: "action", title: "Bajar el volumen", keywords: ["volumen", "mas bajo"], icon: Volume2, run: media("volume -10") });

    // Temas
    const theme = useThemeStore.getState();
    const themes = [...PRESETS.map((p) => ({ id: p.id, name: p.name })), ...(theme.systemAccent ? [{ id: SYSTEM_PRESET_ID, name: "Windows" }] : [])];
    for (const t of themes) {
        if (t.id === theme.presetId) continue;
        out.push({
            id: `theme:${t.id}`,
            kind: "action",
            title: `Tema: ${t.name}`,
            keywords: ["apariencia", "colores", t.id === "light" ? "modo claro" : "modo oscuro"],
            icon: t.id === "light" || t.id === "pastel" ? Sun : Palette,
            run: () => useThemeStore.getState().applyPreset(t.id),
        });
    }

    // Limpieza
    if (useNotificationStore.getState().notifications.length) {
        out.push({ id: "notifications:clear", kind: "action", title: "Borrar todas las notificaciones", keywords: ["vaciar", "limpiar", "avisos"], icon: Eraser, run: () => useNotificationStore.getState().clearNotifications() });
    }
    if (useClipboardStore.getState().items.some((i) => !i.pinned)) {
        out.push({ id: "clipboard:clear", kind: "action", title: "Vaciar el historial del portapapeles", keywords: ["borrar", "limpiar", "copiado"], icon: Eraser, run: () => window.dockApi?.clipboard?.clear() });
    }

    out.push({ id: "settings:open", kind: "setting", title: "Abrir la configuración", keywords: ["ajustes", "opciones", "preferencias"], icon: Settings, run: () => useScreenPanelStore.getState().open() });
    return out;
}

// ---------------------------------------------------------------------------
// Fuentes con datos: apps, juegos y portapapeles
// ---------------------------------------------------------------------------

export function appCommands(installed: InstalledApp[], pinned: PinnedApp[]): PaletteCommand[] {
    const seen = new Set<string>();
    const out: PaletteCommand[] = [];
    // Primero las fijadas (pueden ser archivos que no están en la lista de instaladas)
    for (const app of pinned) {
        seen.add(app.target.toLowerCase());
        out.push({
            id: `app:${app.target}`,
            kind: "app",
            title: app.name,
            subtitle: "En la barra de apps",
            image: app.icon ?? undefined,
            icon: AppWindow,
            run: () => window.dockApi?.launchApp({ kind: app.kind, target: app.target }),
        });
    }
    for (const app of installed) {
        if (seen.has(app.id.toLowerCase())) continue;
        out.push({
            id: `app:${app.id}`,
            kind: "app",
            title: app.name,
            image: app.icon ?? undefined,
            icon: AppWindow,
            run: () => window.dockApi?.launchApp({ kind: "app", target: app.id }),
        });
    }
    return out;
}

export const gameCommands = (games: Game[]): PaletteCommand[] =>
    games.map((game) => ({
        id: `game:${game.id}`,
        kind: "game",
        title: game.name,
        subtitle: [STORE_LABEL[game.store], game.playtimeMin ? `${Math.round(game.playtimeMin / 60)} h jugadas` : null].filter(Boolean).join(" · "),
        keywords: ["jugar", STORE_LABEL[game.store]],
        icon: Gamepad2,
        image: game.iconUrl ?? undefined,
        run: () => window.dockApi?.launchGame(game.id),
    }));

// Solo textos: una imagen no se puede buscar por su contenido
export function clipCommands(): PaletteCommand[] {
    return useClipboardStore
        .getState()
        .items.filter((i) => i.kind === "text" && i.text)
        .map((item) => ({
            id: `clip:${item.id}`,
            kind: "clip",
            title: item.text!.replace(/\s+/g, " ").slice(0, 120),
            subtitle: "Pegar en la app que estabas usando",
            icon: Clipboard,
            run: () => pasteClip(item.id),
        }));
}

export const calcCommand = (expression: string, result: string): PaletteCommand => ({
    id: "calc",
    kind: "calc",
    title: `= ${result}`,
    subtitle: `${expression.trim()} · Enter copia el resultado`,
    icon: Calculator,
    run: () => navigator.clipboard.writeText(result.replace(/,/g, "")),
});

export const webCommand = (query: string): PaletteCommand => ({
    id: "web",
    kind: "web",
    title: `Buscar «${query.trim()}» en la web`,
    subtitle: "Se abre en tu navegador",
    icon: Globe,
    run: () => window.dockApi?.webSearch?.(query.trim()),
});

// Abre la píldora de Productividad en una sección (y, si se indica, en una nota)
function openProductivity(section: string, noteId: string | null = null) {
    const store = useProductivityStore.getState();
    store.setSection(section);
    store.openNote(noteId);
    if (useWidgetsStore.getState().activeId !== "productivity") runShortcut("productivity" as never);
}

/** Notas (buscables por su texto) y crear nota o recordatorio */
export function productivityCommands(): PaletteCommand[] {
    const notes = useNotesStore
        .getState()
        .notes.filter((n) => n.text.trim())
        .map((note): PaletteCommand => {
            const { title, preview } = noteParts(note.text);
            return {
                id: `note:${note.id}`,
                kind: "note",
                title,
                subtitle: preview || undefined,
                keywords: [note.text.slice(0, 2000)], // se busca también dentro del texto
                icon: StickyNote,
                run: () => openProductivity("notes", note.id),
            };
        });
    return [
        {
            id: "notes:new",
            kind: "action",
            title: "Nueva nota",
            keywords: ["apunte", "escribir", "anotar"],
            icon: StickyNote,
            run: () => openProductivity("notes", useNotesStore.getState().create()),
        },
        {
            id: "reminders:new",
            kind: "action",
            title: "Nuevo recordatorio",
            keywords: ["recordar", "aviso", "alarma"],
            icon: AlarmClock,
            run: () => openProductivity("reminders"),
        },
        {
            id: "apps:inbox",
            kind: "action",
            title: "Apps por probar",
            keywords: ["apps", "instalar", "teléfono", "telefono", "móvil", "ntfy"],
            icon: PackagePlus,
            run: () => openProductivity("apps"),
        },
        { id: "todo:new", kind: "action", title: "Nueva tarea", keywords: ["todo", "pendiente"], icon: ListTodo, run: () => openProductivity("todo") },
        ...notes,
    ];
}

// Abre la píldora del calendario en un día (y, si se pide, con el formulario de evento nuevo)
function openCalendar(day: number | null, adding = false) {
    useCalendarViewStore.getState().show(day, adding);
    if (useWidgetsStore.getState().activeId === "calendar") useWidgetsStore.getState().close("calendar"); // reabrir con el día nuevo
    runShortcut("calendar" as never);
}

const eventDate = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const eventDay = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short" });

// Abre el reloj en una pestaña (Mundo, Cronómetro o Alarma)
function openClock(tab: ClockTab) {
    useClockStore.getState().setTab(tab);
    if (useWidgetsStore.getState().activeId !== "clock") runShortcut("clock" as never);
}

/** Cronómetro, alarma y relojes del mundo */
export function clockCommands(): PaletteCommand[] {
    const running = useStopwatchStore.getState().startedAt !== null;
    return [
        {
            id: "clock:stopwatch",
            kind: "action",
            title: running ? "Ver el cronómetro" : "Iniciar el cronómetro",
            keywords: ["cronometro", "contar tiempo", "vueltas"],
            icon: Timer,
            run: () => {
                useStopwatchStore.getState().start();
                openClock("stopwatch");
            },
        },
        { id: "clock:alarm", kind: "action", title: "Poner una alarma", keywords: ["alarma", "despertador", "despertar"], icon: AlarmClock, run: () => openClock("alarm") },
        { id: "clock:world", kind: "action", title: "Añadir reloj de otra ciudad", keywords: ["zona horaria", "hora en", "mundo", "relojes"], icon: Clock, run: () => openClock("world") },
    ];
}

/** Nuevo evento y los próximos 30 días (buscables por título o lugar) */
export function calendarCommands(): PaletteCommand[] {
    const now = Date.now();
    const accent = useThemeStore.getState().pill.accent;
    const upcoming = agenda(now, now + 30 * 86_400_000, accent).map((item): PaletteCommand => ({
        id: `event:${item.key}`,
        kind: "event",
        title: item.title,
        subtitle: `${(item.allDay ? eventDay : eventDate).format(new Date(item.start))}${item.location ? ` · ${item.location}` : ""} · ${item.source}`,
        keywords: item.location ? [item.location] : undefined,
        icon: CalendarDays,
        run: () => openCalendar(item.start),
    }));
    return [
        { id: "calendar:new", kind: "action", title: "Nuevo evento", keywords: ["cita", "reunion", "calendario", "agendar"], icon: CalendarDays, run: () => openCalendar(null, true) },
        ...upcoming,
    ];
}

export { dockActions };
