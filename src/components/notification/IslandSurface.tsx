import type { ReactNode } from "react";
import type { NotificationEffect } from "@/stores/settings.store";

const mix = (color: string, amount: number, base = "transparent") => `color-mix(in srgb, ${color} ${amount}%, ${base})`;

// Fondo oscuro teñido con el color de la app: se distingue sin perder legibilidad
const surface = (accent: string) => mix(accent, 16, "rgb(9 9 11 / 0.94)");

/**
 * Capas visuales del aviso. `replayKey` reinicia las animaciones de llegada (anillos y destello)
 * cuando llega un aviso nuevo sin desmontar la isla.
 *
 *   subtle  → fondo teñido y borde de color, sin animación continua
 *   pulse   → + anillos al llegar y halo que respira
 *   aurora  → + luz recorriendo el borde y manchas de color moviéndose en el fondo
 *
 * Con `sticky` (prioridad) los anillos y el halo siguen latiendo hasta que se atiende.
 */
export function IslandSurface({ accent, effect, sticky = false, replayKey, children }: {
    accent: string;
    effect: NotificationEffect;
    sticky?: boolean;
    replayKey?: number | string;
    children: ReactNode;
}) {
    const animated = effect !== "subtle";
    const aurora = effect === "aurora";
    const rings = sticky ? "infinite" : "2";

    return (
        <>
            {animated && (
                <>
                    {/* Halo */}
                    <span
                        aria-hidden
                        className="island-fx pointer-events-none absolute -inset-3 -z-10 rounded-[inherit] blur-2xl"
                        style={{
                            background: mix(accent, 70),
                            animation: `island-glow 2.4s ease-in-out ${sticky ? "infinite" : "3"} both`,
                        }}
                    />
                    {/* Anillos */}
                    {[0, 0.6].map((delay) => (
                        <span
                            key={`${replayKey}-${delay}`}
                            aria-hidden
                            className="island-fx pointer-events-none absolute inset-0 -z-10 rounded-[inherit] border-2"
                            style={{
                                borderColor: accent,
                                animation: `island-ring 1.6s cubic-bezier(0.2, 0.6, 0.3, 1) ${delay}s ${rings} both`,
                            }}
                        />
                    ))}
                </>
            )}

            {/* Borde: luz giratoria (aurora) o color fijo */}
            <div
                className="relative overflow-hidden rounded-[inherit] p-[1.5px]"
                style={{ background: aurora ? mix(accent, 30) : mix(accent, animated ? 55 : 35) }}
            >
                {aurora && (
                    <span
                        aria-hidden
                        className="island-fx pointer-events-none absolute left-1/2 top-1/2 -ml-[300px] -mt-[300px] size-[600px]"
                        style={{
                            background: `conic-gradient(from 0deg, transparent 0 55%, ${accent} 75%, white 80%, ${accent} 85%, transparent 100%)`,
                            animation: "island-spin 3.2s linear infinite",
                        }}
                    />
                )}

                <div className="relative overflow-hidden rounded-[inherit] backdrop-blur-xl" style={{ background: surface(accent) }}>
                    {aurora && (
                        <div aria-hidden className="pointer-events-none absolute inset-0">
                            <span
                                className="island-fx absolute -left-1/4 top-0 h-[180%] w-2/3 rounded-full opacity-40 blur-2xl"
                                style={{ background: accent, animation: "island-aurora 7s ease-in-out infinite" }}
                            />
                            <span
                                className="island-fx absolute -right-1/4 -top-1/2 h-[160%] w-1/2 rounded-full opacity-25 blur-2xl"
                                style={{
                                    background: mix(accent, 60, "#ffffff"),
                                    animation: "island-aurora 9s ease-in-out -3s infinite reverse",
                                }}
                            />
                        </div>
                    )}

                    {animated && (
                        <span
                            key={replayKey}
                            aria-hidden
                            className="island-fx pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-linear-to-r from-transparent via-white/20 to-transparent"
                            style={{ animation: "island-sheen 1.2s ease-out 0.25s 1 both" }}
                        />
                    )}

                    <div className="relative">{children}</div>
                </div>
            </div>
        </>
    );
}
