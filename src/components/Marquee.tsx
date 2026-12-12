import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

const GAP_PX = 32; // separación entre el final del texto y su copia
const SPEED_PX_S = 28;
const HOLD = 0.18; // fracción del ciclo en reposo al principio (ver @keyframes marquee)

/**
 * Texto de una línea que, si no cabe, se desplaza en bucle (si cabe, se ve normal).
 * El ancho máximo lo pone `className` (p. ej. max-w-36). La animación es CSS sobre transform:
 * no toca el DOM en cada fotograma, así que no despierta los observadores de las islas.
 */
export function Marquee({ text, className = "" }: { text: string; className?: string }) {
    const box = useRef<HTMLSpanElement>(null);
    const first = useRef<HTMLSpanElement>(null);
    const [shift, setShift] = useState(0); // 0 = cabe, no se anima

    useLayoutEffect(() => {
        const container = box.current;
        const content = first.current;
        if (!container || !content) return;

        const measure = () => {
            const overflow = content.offsetWidth > container.clientWidth + 1;
            setShift(overflow ? content.offsetWidth + GAP_PX : 0);
        };
        measure();

        // La fuente variable puede terminar de cargar después, o cambiar el ancho disponible
        const observer = new ResizeObserver(measure);
        observer.observe(container);
        observer.observe(content);
        return () => observer.disconnect();
    }, [text]);

    const moving = shift > 0;
    const duration = moving ? shift / SPEED_PX_S / (1 - HOLD) : 0;

    return (
        <span
            ref={box}
            title={moving ? text : undefined}
            className={`block min-w-0 overflow-hidden whitespace-nowrap ${className}`}
            style={
                moving
                    ? {
                          // Al desplazarse siempre empieza por la izquierda, aunque el padre esté centrado
                          textAlign: "left",
                          maskImage: "linear-gradient(90deg, transparent, #000 6px, #000 calc(100% - 12px), transparent)",
                      }
                    : undefined
            }
        >
            <span
                key={text} // canción nueva: la animación empieza desde el principio
                className="island-fx inline-flex"
                style={
                    moving
                        ? ({
                              "--marquee-shift": `-${shift}px`,
                              animation: `marquee ${duration.toFixed(2)}s linear infinite`,
                          } as CSSProperties)
                        : undefined
                }
            >
                <span ref={first} className="shrink-0">{text}</span>
                {moving && (
                    <span aria-hidden className="shrink-0" style={{ paddingLeft: GAP_PX }}>
                        {text}
                    </span>
                )}
            </span>
        </span>
    );
}
