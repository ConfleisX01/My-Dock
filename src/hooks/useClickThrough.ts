import { useEffect } from "react";

// Todo lo que deba recibir clics debe estar dentro de un elemento que cumpla este selector.
// Los popovers de HeroUI/React Aria (menús, selects, etc.) se renderizan en un portal fuera del dock
// y llevan el atributo data-trigger, por eso se incluyen.
const INTERACTIVE_SELECTOR = "[data-interactive], [data-trigger]";

export function useClickThrough() {
    useEffect(() => {
        let ignoring: boolean | null = null;
        let pressed = false; // botón del mouse pulsado (arrastre en curso)
        let lastX = -1;
        let lastY = -1;
        let frame = 0;

        const setIgnore = (value: boolean) => {
            if (value === ignoring) return; // evita spam de IPC
            ignoring = value;
            window.dockApi?.setIgnoreMouseEvents(value);
        };

        const evaluate = (target: Element | null) => {
            if (pressed) return; // no cambies de estado a mitad de un arrastre
            setIgnore(!target?.closest(INTERACTIVE_SELECTOR));
        };

        // Reevalúa con la última posición conocida (el DOM pudo cambiar con el mouse quieto)
        const recheck = () => {
            if (lastX < 0) return;
            evaluate(document.elementFromPoint(lastX, lastY));
        };

        const scheduleRecheck = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(recheck);
        };

        const onMove = (e: MouseEvent) => {
            lastX = e.clientX;
            lastY = e.clientY;
            evaluate(e.target as Element | null);
        };

        const onDown = () => {
            pressed = true;
        };

        const onUp = () => {
            pressed = false;
            recheck();
        };

        const onBlur = () => {
            pressed = false;
        };

        const onLeave = () => {
            if (pressed) return;
            lastX = -1;
            lastY = -1;
            setIgnore(true);
        };

        setIgnore(true);

        document.addEventListener("mousemove", onMove);
        document.addEventListener("mousedown", onDown);
        window.addEventListener("mouseup", onUp);
        window.addEventListener("blur", onBlur);
        document.documentElement.addEventListener("mouseleave", onLeave);

        // El DOM cambia bajo un cursor quieto: expandir/colapsar, aparecer/descartar notificaciones, scroll
        document.addEventListener("transitionend", scheduleRecheck, true);
        document.addEventListener("animationend", scheduleRecheck, true);
        document.addEventListener("scroll", scheduleRecheck, true);

        const observer = new MutationObserver(scheduleRecheck);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style"],
        });

        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();

            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mousedown", onDown);
            window.removeEventListener("mouseup", onUp);
            window.removeEventListener("blur", onBlur);
            document.documentElement.removeEventListener("mouseleave", onLeave);

            document.removeEventListener("transitionend", scheduleRecheck, true);
            document.removeEventListener("animationend", scheduleRecheck, true);
            document.removeEventListener("scroll", scheduleRecheck, true);
        };
    }, []);
}