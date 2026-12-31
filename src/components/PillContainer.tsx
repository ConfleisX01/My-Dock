import * as motion from "motion/react-client";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type WheelEvent } from "react";
import { PillIdContext } from "@/components/pill-owner";
import { PillPeek, type PeekAlign } from "@/components/PillPeek";
import { onColor } from "@/lib/color";
import { entryPoint, focusVisible, holdFocus, isHolding } from "@/lib/focus";
import { takeOpenedByShortcut } from "@/lib/keyboard-mode";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { useSettingsStore, type OthersEffect } from "@/stores/settings.store";
import { useWidgetsStore } from "@/stores/widgets.store";

interface PillProps {
    id: string;
    // Nombre para lectores de pantalla, con el dato que muestra (p. ej. "Hora, 10:30 p. m.")
    label: string;
    collapsed: ReactNode;
    expanded?: ReactNode;
    compact?: ReactNode;
    circular?: boolean;
    highlight?: boolean;
    // Color propio de la píldora (#rrggbb), p. ej. el de la portada de la canción: sustituye
    // al acento del tema dentro de ella y tiñe el fondo cuando está resaltada o abierta
    tint?: string | null;
    // Capa encima del contenido, posicionada respecto a la píldora (p. ej. una barra de progreso
    // en su borde). Va fuera del contenido animado para no moverse con él al expandir/contraer
    overlay?: ReactNode;
    className?: string;
    // Si se indica, el clic ejecuta esta acción en vez de expandir la píldora
    onPress?: () => void;
    // Clic derecho: abre Configuración en esta sección (por defecto, Widgets)
    settingsSection?: ScreenSection;
    // Gestos opcionales (p. ej. la música: rueda = volumen, clic central = pausa)
    onWheel?: (e: WheelEvent<HTMLDivElement>) => void;
    onMiddleClick?: () => void;
    // Vista previa al dejar el puntero encima (ver PillPeek); sin ella, la píldora no tiene
    peek?: ReactNode;
}

const PEEK_DELAY_MS = 450; // lo que hay que dejar el puntero quieto encima para que aparezca
const PEEK_LEAVE_MS = 120; // margen al salir (para poder bajar de la píldora a la tarjeta)
const PEEK_EDGE_PX = 150; // cerca del borde de la ventana, la tarjeta se alinea con la píldora

const spring = { type: "spring", duration: 0.5, bounce: 0.2 } as const;

// Aspecto de las píldoras mientras otra está abierta (ajuste "Las demás, al abrir una")
const NORMAL = { scale: 1, opacity: 1, filter: "blur(0px)" };
const AWAY: Record<OthersEffect, typeof NORMAL> = {
    recede: { scale: 0.9, opacity: 0.55, filter: "blur(1.2px)" },
    dim: { scale: 1, opacity: 0.6, filter: "blur(0px)" },
    none: NORMAL,
};
const fade = { type: "tween", duration: 0.25, ease: "easeOut" } as const;

// Luz y brillos del cristal (vacíos con un tema sólido), sin el degradado del tema
const GLASS_LAYERS = "var(--glass-light-layer, none), var(--pill-gloss, none)";

const mix = (color: string, amount: number, base: string) => `color-mix(in srgb, ${color} ${amount}%, ${base})`;

// Variables y colores de una píldora con color propio. Solo colores de fondo y borde (no
// degradados) para que transition-colors suavice el cambio de una canción a otra
function tintStyle(tint: string, highlight: boolean, isOpen: boolean): Record<string, string> {
    const style: Record<string, string> = {
        "--pill-accent": tint,
        "--pill-on-accent": onColor(tint),
    };
    // Sin el degradado del tema (taparía el color de fondo teñido), pero con los brillos del
    // cristal si el tema los tiene (son translúcidos)
    if (isOpen) {
        style.backgroundImage = GLASS_LAYERS;
        style.backgroundColor = mix(tint, 18, "var(--pill-bg)");
        style.borderColor = mix(tint, 35, "var(--pill-border)");
    } else if (highlight) {
        style.backgroundImage = GLASS_LAYERS;
        style.backgroundColor = mix(tint, 30, "var(--pill-bg)");
        style.borderColor = mix(tint, 45, "var(--pill-border)");
    }
    // Vidrio esmerilado: el color va en el velo, encima del fondo desenfocado (index.css)
    if (style.backgroundColor) style["--frost-tint"] = style.backgroundColor;
    return style;
}

// ---------------------------------------------------------------------------
// "En uso": la píldora no se contrae mientras el puntero está encima de ella (o de algo que
// abrió en un portal, como el selector de fecha) o mientras se escribe en uno de sus campos.
// ---------------------------------------------------------------------------

const EDITABLE = "input:not([type=button]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, [contenteditable]:not([contenteditable=false])";

const ownSelector = (id: string) => `[data-pill-id="${id}"], [data-pill-owner="${id}"]`;

const belongsTo = (target: EventTarget | null, id: string) =>
    target instanceof Element && !!target.closest(ownSelector(id));

// Puntero encima ahora mismo (sirve al abrir: el cursor ya estaba dentro y no habrá "entrar")
const hoveredNow = (id: string) =>
    Array.from(document.querySelectorAll(ownSelector(id))).some((el) => el.matches(":hover"));

// Escribiendo en un campo de la píldora (aunque el puntero esté en otra parte). Exige que la
// ventana del dock tenga el foco: al hacer clic en otra app el campo sigue siendo el
// activeElement del documento, pero ya no se está escribiendo en él
const editingIn = (id: string) => {
    const active = document.activeElement;
    return document.hasFocus() && !!active && active.matches(EDITABLE) && belongsTo(active, id);
};

// Navegando con el teclado dentro de la píldora (modo teclado, ver useKeyboardFocus)
const keyboardIn = (id: string) => isHolding("keyboard") && document.hasFocus() && belongsTo(document.activeElement, id);

/**
 * Contrae la píldora `id` cuando lleva `closeMs` sin usarse. Avisa al store de si está en uso,
 * para que una notificación entrante no la cierre mientras la estás usando.
 */
function useAutoClose(id: string, isOpen: boolean) {
    const autoClose = useSettingsStore((s) => s.pills.autoClose);
    const closeMs = useSettingsStore((s) => s.pills.closeAfterMs);
    const close = useWidgetsStore((s) => s.close);
    const setEngaged = useWidgetsStore((s) => s.setEngaged);

    useEffect(() => {
        if (!isOpen) return;

        let hovering = hoveredNow(id);
        let timer: ReturnType<typeof setTimeout> | undefined;
        let focusTimer: ReturnType<typeof setTimeout> | undefined;
        // Ya cerrada: un update que llegue tarde (p. ej. el del foco al pulsar para cerrarla) no
        // debe dejar programado otro cierre, que cerraría la píldora al volver a abrirla
        let disposed = false;

        const engaged = () => hovering || editingIn(id) || keyboardIn(id);

        // Reinicia la cuenta completa cada vez que se deja de usar
        const update = () => {
            if (disposed) return;
            clearTimeout(timer);
            timer = undefined;
            const inUse = engaged();
            setEngaged(id, inUse);
            if (!autoClose) return;
            // En uso: se vuelve a mirar cada cierto tiempo, por si se perdió algún evento
            // (sin esto, un focusout o un "salir" que no llegue la dejaría abierta para siempre)
            if (inUse) {
                timer = setTimeout(update, closeMs);
                return;
            }
            timer = setTimeout(() => {
                if (!engaged()) close(id); // última comprobación por si algo cambió sin evento
            }, closeMs);
        };

        const onPointerOver = (e: PointerEvent) => {
            const inside = belongsTo(e.target, id);
            if (inside === hovering) return;
            hovering = inside;
            update();
        };

        // El puntero salió de la ventana del dock (p. ej. a otro monitor)
        const onLeaveWindow = () => {
            if (!hovering) return;
            hovering = false;
            update();
        };

        // Tras focusin/focusout, document.activeElement aún no se ha actualizado
        const onFocusChange = () => {
            clearTimeout(focusTimer);
            focusTimer = setTimeout(update);
        };

        update();

        document.addEventListener("pointerover", onPointerOver);
        document.documentElement.addEventListener("mouseleave", onLeaveWindow);
        document.addEventListener("focusin", onFocusChange);
        document.addEventListener("focusout", onFocusChange);
        // La ventana del dock gana o pierde el foco del sistema (clic en otra app)
        window.addEventListener("focus", onFocusChange);
        window.addEventListener("blur", onFocusChange);

        return () => {
            disposed = true;
            clearTimeout(timer);
            clearTimeout(focusTimer);
            setEngaged(id, false);
            document.removeEventListener("pointerover", onPointerOver);
            document.documentElement.removeEventListener("mouseleave", onLeaveWindow);
            document.removeEventListener("focusin", onFocusChange);
            document.removeEventListener("focusout", onFocusChange);
            window.removeEventListener("focus", onFocusChange);
            window.removeEventListener("blur", onFocusChange);
        };
    }, [id, isOpen, autoClose, closeMs, close, setEngaged]);
}

export function PillContainer({
    id, label, collapsed, expanded, circular = false, compact, className = "", highlight = false, tint, overlay, onPress,
    settingsSection = "pills", onWheel, onMiddleClick, peek,
}: PillProps) {
    const isOpen = useWidgetsStore((s) => s.activeId === id);
    const otherOpen = useWidgetsStore((s) => s.activeId !== null && s.activeId !== id);
    const toggle = useWidgetsStore((s) => s.toggle);
    const close = useWidgetsStore((s) => s.close);
    const compactOthers = useSettingsStore((s) => s.pills.compactOthers);
    const othersEffect = useSettingsStore((s) => s.pills.othersEffect);
    const ref = useRef<HTMLDivElement>(null);
    const openedByKeyboard = useRef(false);

    useAutoClose(id, isOpen);

    // Vista previa: solo con todo cerrado (abrir una píldora o que llegue otra la quita)
    const previewsOn = useSettingsStore((s) => s.pills.hoverPreview);
    const anyOpen = useWidgetsStore((s) => s.activeId !== null);
    const [peekShown, setPeekShown] = useState(false);
    const [peekAlign, setPeekAlign] = useState<PeekAlign>("center");
    const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const canPeek = !!peek && previewsOn && !anyOpen;
    useEffect(() => () => clearTimeout(peekTimer.current), []);

    const peekEnter = () => {
        clearTimeout(peekTimer.current);
        if (!canPeek || peekShown) return;
        peekTimer.current = setTimeout(() => {
            // Junto a un borde de la ventana se alinea con ese lado para no salirse
            const rect = ref.current?.getBoundingClientRect();
            if (rect) setPeekAlign(rect.left < PEEK_EDGE_PX ? "left" : window.innerWidth - rect.right < PEEK_EDGE_PX ? "right" : "center");
            setPeekShown(true);
        }, PEEK_DELAY_MS);
    };
    const peekLeave = () => {
        clearTimeout(peekTimer.current);
        peekTimer.current = setTimeout(() => setPeekShown(false), PEEK_LEAVE_MS);
    };

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        if (isOpen) {
            // Abierta con Enter/Espacio: el foco entra en su contenido (o en la píldora si no tiene nada)
            if (!openedByKeyboard.current) return;
            openedByKeyboard.current = false;
            const frame = requestAnimationFrame(() => focusVisible(entryPoint(el) ?? el));
            return () => cancelAnimationFrame(frame);
        }
        // Se cerró (Escape, clic o sola) con el foco dentro: vuelve a la píldora en vez de perderse
        // (al desmontarse el contenido enfocado, el foco pasa a <body>)
        const active = document.activeElement;
        if (isHolding("keyboard") && (active === document.body || el.contains(active))) focusVisible(el);
    }, [isOpen]);

    // Modo compacto: con otra abierta, esta se reduce a su icono (y desaparece si no tiene)
    const asCompact = otherOpen && compactOthers;
    const isCircle = !isOpen && (circular || asCompact);

    if (asCompact && !compact) return null;

    const activate = () => (onPress ? onPress() : toggle(id));

    const openSettings = (e: MouseEvent) => {
        e.preventDefault(); // sin el menú contextual de Chromium
        useWidgetsStore.getState().close();
        useScreenPanelStore.getState().open(settingsSection);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        // Escape desde cualquier parte de la píldora abierta (preventDefault: useKeyboardFocus
        // no debe salir además del modo teclado)
        if (e.key === "Escape" && isOpen) {
            e.preventDefault();
            e.stopPropagation();
            close(id);
            // Abierta con su atajo global: Escape vuelve directamente a la app de antes
            if (takeOpenedByShortcut(id)) {
                (document.activeElement as HTMLElement | null)?.blur();
                holdFocus("keyboard", false);
            }
            return;
        }
        // Enter/Espacio solo sobre la propia píldora, no sobre los botones de su contenido
        if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            openedByKeyboard.current = !isOpen && !onPress;
            activate();
        }
    };

    const shape = isOpen
        ? "p-4 w-fit"
        : isCircle
            ? "size-10 p-0 justify-center"
            : "h-10 px-4 w-fit";

    return (
        <PillIdContext value={id}>
            {/* Píldora y vista previa juntas: pasar de una a otra no cuenta como salir */}
            <div className="relative" onPointerEnter={peekEnter} onPointerLeave={peekLeave}>
                <motion.div
                    ref={ref}
                    data-interactive
                    data-pill-id={id}
                    // Contraída es un botón; abierta, un grupo con su contenido (los botones de dentro
                    // no pueden ir dentro de otro botón). Sigue siendo enfocable para volver a ella
                    role={isOpen ? "group" : "button"}
                    tabIndex={isOpen ? -1 : 0}
                    aria-label={label}
                    aria-expanded={onPress ? undefined : isOpen}
                    onKeyDown={onKeyDown}
                    layout
                    onClick={activate}
                    onContextMenu={openSettings}
                    onWheel={onWheel}
                    // Clic central: sin el desplazamiento automático de Chromium al pulsarlo
                    onMouseDown={onMiddleClick ? (e) => e.button === 1 && e.preventDefault() : undefined}
                    onAuxClick={onMiddleClick ? (e) => {
                        if (e.button !== 1) return;
                        e.preventDefault();
                        onMiddleClick();
                    } : undefined}
                    // Con otra abierta se aparta (ver AWAY); el puntero o el foco la devuelven a la normalidad
                    initial={false}
                    animate={otherOpen ? AWAY[othersEffect] : NORMAL}
                    whileHover={otherOpen ? NORMAL : undefined}
                    whileFocus={otherOpen ? NORMAL : undefined}
                    transition={{ layout: spring, default: fade }}
                    style={{ borderRadius: isOpen ? 20 : 100, ...(tint ? tintStyle(tint, highlight, isOpen) : {}) }}
                    className={`pill-scope relative flex items-center border border-(--pill-border) text-(--pill-fg) cursor-pointer overflow-hidden outline-none transition-[color,background-color,border-color,box-shadow] duration-500 focus-visible:ring-2 focus-visible:ring-pill-accent focus-visible:ring-offset-2 focus-visible:ring-offset-transparent ${
                        highlight ? "pill-highlight" : "pill-surface"
                    } ${shape} ${className}`}
                >
                    <motion.div layout="position" className="flex items-center gap-2">
                        {isOpen ? expanded : asCompact ? compact : collapsed}
                    </motion.div>
                    {overlay}
                </motion.div>
                {peek && (
                    <PillPeek
                        id={id}
                        visible={peekShown && canPeek}
                        align={peekAlign}
                        onOpen={() => {
                            setPeekShown(false);
                            activate();
                        }}
                    >
                        {peek}
                    </PillPeek>
                )}
            </div>
        </PillIdContext>
    );
}
