import * as motion from "motion/react-client";
import { useEffect, type ReactNode } from "react";
import { PillIdContext } from "@/components/pill-owner";
import { useSettingsStore } from "@/stores/settings.store";
import { useWidgetsStore } from "@/stores/widgets.store";

interface PillProps {
    id: string;
    collapsed: ReactNode;
    expanded?: ReactNode;
    compact?: ReactNode;
    circular?: boolean;
    highlight?: boolean;
    className?: string;
    // Si se indica, el clic ejecuta esta acción en vez de expandir la píldora
    onPress?: () => void;
}

const spring = { type: "spring", duration: 0.5, bounce: 0.2 } as const;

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

        const engaged = () => hovering || editingIn(id);

        // Reinicia la cuenta completa cada vez que se deja de usar
        const update = () => {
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
        const onFocusChange = () => setTimeout(update);

        update();

        document.addEventListener("pointerover", onPointerOver);
        document.documentElement.addEventListener("mouseleave", onLeaveWindow);
        document.addEventListener("focusin", onFocusChange);
        document.addEventListener("focusout", onFocusChange);
        // La ventana del dock gana o pierde el foco del sistema (clic en otra app)
        window.addEventListener("focus", onFocusChange);
        window.addEventListener("blur", onFocusChange);

        return () => {
            clearTimeout(timer);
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
    id, collapsed, expanded, circular = false, compact, className = "", highlight = false, onPress,
}: PillProps) {
    const isOpen = useWidgetsStore((s) => s.activeId === id);
    const otherOpen = useWidgetsStore((s) => s.activeId !== null && s.activeId !== id);
    const toggle = useWidgetsStore((s) => s.toggle);

    useAutoClose(id, isOpen);

    const isCircle = !isOpen && (circular || otherOpen);

    if (otherOpen && !compact) return null;

    const shape = isOpen
        ? "p-4 w-fit"
        : isCircle
            ? "size-10 p-0 justify-center"
            : "h-10 px-4 w-fit";

    return (
        <PillIdContext value={id}>
            <motion.div
                data-interactive
                data-pill-id={id}
                layout
                onClick={() => (onPress ? onPress() : toggle(id))}
                transition={{ layout: spring }}
                style={{ borderRadius: isOpen ? 20 : 100 }}
                className={`flex items-center border border-(--pill-border) text-(--pill-fg) cursor-pointer overflow-hidden transition-colors ${
                    highlight ? "bg-(--pill-highlight)" : "bg-(--pill-bg)"
                } ${shape} ${
                    otherOpen ? "opacity-60" : ""
                } ${className}`}
            >
                <motion.div layout="position" className="flex items-center gap-2">
                    {isOpen ? expanded : otherOpen ? compact : collapsed}
                </motion.div>
            </motion.div>
        </PillIdContext>
    );
}
