// Duración y retraso de cada barra: ritmos distintos para que no se muevan al unísono
const BARS = [
    { duration: 0.9, delay: -0.2 },
    { duration: 0.65, delay: -0.5 },
    { duration: 1.1, delay: -0.1 },
    { duration: 0.8, delay: -0.65 },
];

/**
 * Barras de ecualizador con el color de acento: se mueven mientras suena y se quedan bajas
 * en pausa. Animación CSS sobre transform (la compone la GPU, no toca el DOM).
 */
export function Equalizer({ playing, className = "" }: { playing: boolean; className?: string }) {
    return (
        <span aria-hidden className={`flex h-3 shrink-0 items-end gap-[2px] ${className}`}>
            {BARS.map(({ duration, delay }, i) => (
                <span
                    key={i}
                    className={`island-fx h-full w-[3px] origin-bottom rounded-full bg-pill-accent transition-opacity duration-300 ${
                        playing ? "" : "opacity-40"
                    }`}
                    style={
                        playing
                            ? { animation: `eq-bounce ${duration}s ease-in-out ${delay}s infinite` }
                            : { transform: "scaleY(0.3)" }
                    }
                />
            ))}
        </span>
    );
}
