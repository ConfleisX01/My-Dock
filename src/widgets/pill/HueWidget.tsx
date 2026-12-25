import { useEffect, useRef, useState, type FormEvent, type ReactNode, type WheelEvent } from "react";
import { Lightbulb, LightbulbOff, Power, Shuffle, Square, Sun, Timer, X } from "lucide-react";
import { Slider } from "@heroui/react";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import { onColor } from "@/lib/color";
import { formatRemaining, kelvinToHex, sendHue } from "@/lib/hue";
import { useHueStore } from "@/stores/hue.store";
import { useWidgetsStore } from "@/stores/widgets.store";
import type { HueCatalog, HueState } from "@/types/hue";

type Tab = "color" | "scenes" | "effects" | "more";
const TABS: { id: Tab; label: string }[] = [
    { id: "color", label: "Color" },
    { id: "scenes", label: "Escenas" },
    { id: "effects", label: "Efectos" },
    { id: "more", label: "Más" },
];

const WHITES = [2200, 2700, 3500, 4500, 5500, 6500];
const TIMER_MINUTES = [15, 30, 60, 120];
const GRADUAL_MINUTES = [10, 20, 30];

const WHEEL_STEP = 5; // % de brillo por "muesca" de la rueda
const NOTCH_PX = 100;
const SEND_MS = 120; // ritmo máximo de comandos mientras se arrastra o gira la rueda

// Nombre de lo que está en marcha (animación por software o efecto del foco)
function runningName(state: HueState, catalog: HueCatalog | null): string | null {
    if (state.animation) {
        return catalog?.animations.find((a) => a.key === state.animation)?.name ?? capitalize(state.animation);
    }
    if (state.effect) return catalog?.effects.find((e) => e.key === state.effect)?.name ?? "Efecto";
    return null;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function describe(state: HueState, catalog: HueCatalog | null): string {
    if (!state.power) return "Apagada";
    const what =
        runningName(state, catalog) ??
        catalog?.scenes.find((s) => s.key === state.scene)?.name ??
        (state.mode === "temperature" && state.kelvin ? `Blanco ${state.kelvin} K` : (catalog?.colors.find((c) => c.key === state.named)?.name ?? "Color"));
    return state.brightness !== null ? `${what} · ${state.brightness}%` : what;
}

/** Envía el brillo como mucho cada SEND_MS (el último valor siempre llega). */
function useBrightnessSender() {
    const last = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const pending = useRef<number | null>(null);

    // Al cerrar la píldora en mitad de un arrastre, el último brillo también llega
    useEffect(
        () => () => {
            clearTimeout(timer.current);
            if (pending.current !== null) sendHue({ cmd: "brightness", value: pending.current });
        },
        []
    );

    return (value: number) => {
        const target = Math.min(100, Math.max(1, Math.round(value)));
        useHueStore.getState().patch({ brightness: target, power: true });
        pending.current = target;
        const flush = () => {
            timer.current = undefined;
            if (pending.current === null) return;
            last.current = Date.now();
            sendHue({ cmd: "brightness", value: pending.current });
            pending.current = null;
        };
        const wait = SEND_MS - (Date.now() - last.current);
        if (wait <= 0) flush();
        else timer.current ??= setTimeout(flush, wait);
    };
}

function Chip({ active, onPress, children, title }: {
    active?: boolean;
    onPress: () => void;
    children: ReactNode;
    title?: string;
}) {
    return (
        <button
            type="button"
            title={title}
            aria-pressed={active}
            onClick={onPress}
            className={`flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] outline-none transition focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                active ? "bg-pill-accent text-pill-on-accent" : "bg-pill-fg/5 text-pill-fg/80 hover:bg-pill-fg/10 hover:text-pill-fg"
            }`}
        >
            {children}
        </button>
    );
}

function Swatch({ color, label, active, onPress }: { color: string; label: string; active?: boolean; onPress: () => void }) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={active}
            onClick={onPress}
            className={`size-7 rounded-full outline-none transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                active ? "ring-2 ring-pill-fg/70" : "ring-1 ring-pill-fg/10"
            }`}
            style={{ background: color }}
        />
    );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex min-h-5 items-center justify-between px-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-pill-fg/40">{title}</p>
                {action}
            </div>
            {children}
        </div>
    );
}

function ColorTab({ state, catalog }: { state: HueState; catalog: HueCatalog | null }) {
    return (
        <>
            <Section
                title="Colores"
                action={
                    <button
                        type="button"
                        onClick={() => sendHue({ cmd: "random" })}
                        className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-pill-fg/50 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        <Shuffle className="size-3" /> Aleatorio
                    </button>
                }
            >
                <div className="grid grid-cols-7 justify-items-center gap-y-2">
                    {catalog?.colors.map((c) => (
                        <Swatch
                            key={c.key}
                            color={c.color}
                            label={c.name ?? capitalize(c.key)}
                            active={state.power === true && state.named === c.key && !state.scene}
                            onPress={() => sendHue({ cmd: "color", color: c.color })}
                        />
                    ))}
                </div>
            </Section>
            <Section title="Blancos">
                <div className="grid grid-cols-6 justify-items-center">
                    {WHITES.map((k) => (
                        <Swatch
                            key={k}
                            color={kelvinToHex(k)}
                            label={`${k} K`}
                            active={state.power === true && !state.scene && state.mode === "temperature" && Math.abs((state.kelvin ?? 0) - k) < 150}
                            onPress={() => sendHue({ cmd: "temperature", kelvin: k })}
                        />
                    ))}
                </div>
            </Section>
        </>
    );
}

function ScenesTab({ state, catalog }: { state: HueState; catalog: HueCatalog | null }) {
    const [name, setName] = useState("");
    const scenes = catalog?.scenes ?? [];
    const current = state.power === true ? state.scene : null;

    const save = (e: FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        sendHue({ cmd: "save_scene", name: name.trim() });
        setName("");
    };

    return (
        <>
            <div className="grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                {scenes.map((scene) => (
                    <div key={scene.key} className="group relative">
                        <button
                            type="button"
                            aria-pressed={current === scene.key}
                            onClick={() => sendHue({ cmd: "scene", key: scene.key })}
                            className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[11px] outline-none transition focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                                current === scene.key ? "bg-pill-fg/15 ring-1 ring-pill-fg/30" : "bg-pill-fg/5 hover:bg-pill-fg/10"
                            }`}
                        >
                            <span className="size-3 shrink-0 rounded-full" style={{ background: scene.color, boxShadow: `0 0 8px ${scene.color}` }} />
                            <span className="min-w-0 truncate">{scene.name}</span>
                        </button>
                        {scene.custom && (
                            <button
                                type="button"
                                aria-label={`Borrar la escena ${scene.name}`}
                                onClick={() => sendHue({ cmd: "delete_scene", key: scene.key })}
                                className="absolute right-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-pill-fg/40 opacity-0 transition hover:bg-pill-fg/10 hover:text-pill-fg focus-visible:opacity-100 group-hover:opacity-100"
                            >
                                <X className="size-3" />
                            </button>
                        )}
                    </div>
                ))}
            </div>
            <form onSubmit={save} className="flex items-center gap-1.5 rounded-xl bg-pill-fg/5 py-1 pl-2.5 pr-1 focus-within:bg-pill-fg/10">
                <input
                    value={name}
                    maxLength={40}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Guardar el color actual como…"
                    aria-label="Nombre de la escena nueva"
                    className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-pill-fg/35"
                />
                <button
                    type="submit"
                    disabled={!name.trim()}
                    className="h-6 shrink-0 rounded-lg bg-pill-accent px-2.5 text-[11px] text-pill-on-accent disabled:opacity-30"
                >
                    Guardar
                </button>
            </form>
        </>
    );
}

function EffectsTab({ state, catalog }: { state: HueState; catalog: HueCatalog | null }) {
    const [speed, setSpeed] = useState(5);
    const running = state.animation || state.effect;

    return (
        <>
            <div className="flex items-center gap-3 px-1">
                <span className="text-[10px] font-medium uppercase tracking-wide text-pill-fg/40">Velocidad</span>
                <Slider
                    aria-label="Velocidad de efectos y animaciones"
                    value={speed}
                    minValue={1}
                    maxValue={10}
                    step={1}
                    onChange={(v) => setSpeed(Array.isArray(v) ? v[0] : v)}
                    className="min-w-0 flex-1"
                >
                    <Slider.Track>
                        <Slider.Fill />
                        <Slider.Thumb />
                    </Slider.Track>
                </Slider>
                <span className="w-4 text-right text-[11px] tabular-nums text-pill-fg/40">{speed}</span>
            </div>
            {state.supportsEffects && (
                <Section title="Del foco">
                    <div className="flex flex-wrap gap-1">
                        {catalog?.effects.map((fx) => (
                            <Chip key={fx.key} active={state.effect === fx.key} onPress={() => sendHue({ cmd: "effect", key: fx.key, speed })}>
                                {fx.name}
                            </Chip>
                        ))}
                    </div>
                </Section>
            )}
            <Section title="Animaciones">
                <div className="flex flex-wrap gap-1">
                    {catalog?.animations.map((a) => (
                        <Chip key={a.key} active={state.animation === a.key} onPress={() => sendHue({ cmd: "animation", key: a.key, speed })}>
                            {a.name}
                        </Chip>
                    ))}
                </div>
            </Section>
            {running && (
                <button
                    type="button"
                    onClick={() => sendHue({ cmd: "stop" })}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-pill-fg/5 py-1.5 text-[11px] hover:bg-pill-fg/10"
                >
                    <Square className="size-3" fill="currentColor" /> Detener
                </button>
            )}
        </>
    );
}

function MoreTab({ state }: { state: HueState }) {
    const now = useNow("second", state.timerEndsAt !== null);
    return (
        <>
            <Section
                title="Apagar en"
                action={
                    state.timerEndsAt !== null && (
                        <button
                            type="button"
                            onClick={() => sendHue({ cmd: "timer_cancel" })}
                            className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-pill-fg/50 hover:bg-pill-fg/10 hover:text-pill-fg"
                        >
                            <X className="size-3" /> Cancelar
                        </button>
                    )
                }
            >
                {state.timerEndsAt !== null ? (
                    <p className="flex items-center gap-2 px-1 text-xs">
                        <Timer className="size-3.5 text-pill-accent" />
                        Se apaga en <span className="font-semibold tabular-nums">{formatRemaining(state.timerEndsAt, now.getTime())}</span>
                    </p>
                ) : (
                    <div className="flex flex-wrap gap-1">
                        {TIMER_MINUTES.map((m) => (
                            <Chip key={m} onPress={() => sendHue({ cmd: "timer", minutes: m })}>
                                {m < 60 ? `${m} min` : `${m / 60} h`}
                            </Chip>
                        ))}
                    </div>
                )}
            </Section>
            <Section title="Amanecer (despertar)">
                <div className="flex flex-wrap gap-1">
                    {GRADUAL_MINUTES.map((m) => (
                        <Chip key={m} onPress={() => sendHue({ cmd: "wake", minutes: m })}>{m} min</Chip>
                    ))}
                </div>
            </Section>
            <Section title="Dormir (atenuar y apagar)">
                <div className="flex flex-wrap gap-1">
                    {GRADUAL_MINUTES.map((m) => (
                        <Chip key={m} onPress={() => sendHue({ cmd: "sleep", minutes: m })}>{m} min</Chip>
                    ))}
                </div>
            </Section>
        </>
    );
}

/**
 * Luz Philips Hue por Bluetooth: solo aparece mientras el foco está conectado (el servicio de
 * Python lo busca y se reconecta solo). Rueda = brillo, clic central = encender/apagar.
 */
export function HueWidget() {
    const status = useHueStore((s) => s.status);
    const state = useHueStore((s) => s.state);
    const catalog = useHueStore((s) => s.catalog);
    const error = useHueStore((s) => s.error);
    const isOpen = useWidgetsStore((s) => s.activeId === "hue");
    const [tab, setTab] = useState<Tab>("color");
    const sendBrightness = useBrightnessSender();
    const wheel = useRef(0);

    if (status !== "connected" || !state) return null;

    const on = state.power === true;
    const color = state.color ?? "#ffd9a0";
    const brightness = state.brightness ?? 0;
    const name = state.name || "Luz";

    const onWheel = (e: WheelEvent) => {
        wheel.current += -(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY);
        const steps = Math.trunc(wheel.current / NOTCH_PX);
        if (!steps) return;
        wheel.current -= steps * NOTCH_PX;
        const current = useHueStore.getState().state;
        const base = current?.power ? current.brightness ?? 50 : 0;
        sendBrightness(base + steps * WHEEL_STEP);
    };

    const bulb = (className: string) =>
        on ? <Lightbulb className={className} style={{ color }} fill={color} fillOpacity={0.35} /> : <LightbulbOff className={`${className} text-pill-fg/50`} />;

    return (
        <PillContainer
            id="hue"
            settingsSection="hue"
            label={`Luz ${name}, ${on ? `encendida al ${brightness}%` : "apagada"}`}
            tint={on ? color : null}
            onWheel={onWheel}
            onMiddleClick={() => sendHue({ cmd: "toggle" })}
            compact={bulb("w-5")}
            collapsed={
                <span className="flex items-center gap-1.5">
                    {bulb("w-4")}
                    <span className="text-xs tabular-nums">{on ? `${brightness}%` : "Apagada"}</span>
                    {state.timerEndsAt !== null && <Timer className="w-3 text-pill-fg/50" />}
                </span>
            }
            expanded={
                <div className="flex w-72 cursor-default flex-col gap-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-3 px-1">
                        <span
                            className="flex size-9 shrink-0 items-center justify-center rounded-full transition-colors"
                            style={{ background: on ? `color-mix(in srgb, ${color} 25%, transparent)` : "color-mix(in srgb, var(--pill-fg) 6%, transparent)" }}
                        >
                            {bulb("size-5")}
                        </span>
                        <div className="min-w-0 flex-1">
                            <h3 className="truncate text-sm font-semibold">{name}</h3>
                            <p className="truncate text-[11px] text-pill-fg/50">{describe(state, catalog)}</p>
                        </div>
                        <button
                            type="button"
                            aria-label={on ? "Apagar la luz" : "Encender la luz"}
                            aria-pressed={on}
                            onClick={() => sendHue({ cmd: "power", on: !on })}
                            className={`flex size-10 shrink-0 items-center justify-center rounded-full outline-none transition active:scale-90 focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                                on ? "shadow-lg hover:brightness-110" : "bg-pill-fg/10 text-pill-fg/70 hover:bg-pill-fg/15 hover:text-pill-fg"
                            }`}
                            style={on ? { background: color, color: onColor(color), boxShadow: `0 6px 18px -4px ${color}` } : undefined}
                        >
                            <Power className="size-4" />
                        </button>
                    </div>

                    <div className="flex items-center gap-2 px-1">
                        <Sun className="size-3.5 shrink-0 text-pill-fg/50" />
                        <Slider
                            aria-label="Brillo"
                            value={on ? Math.max(1, brightness) : 1}
                            minValue={1}
                            maxValue={100}
                            step={1}
                            onChange={(v) => sendBrightness(Array.isArray(v) ? v[0] : v)}
                            className="min-w-0 flex-1"
                        >
                            <Slider.Track>
                                <Slider.Fill />
                                <Slider.Thumb />
                            </Slider.Track>
                        </Slider>
                        <span className="w-8 text-right text-[11px] tabular-nums text-pill-fg/50">{on ? `${brightness}%` : "—"}</span>
                    </div>

                    <div role="tablist" aria-label="Controles de la luz" className="flex gap-0.5 rounded-full bg-pill-fg/5 p-0.5">
                        {TABS.map((t) => (
                            <button
                                key={t.id}
                                type="button"
                                role="tab"
                                aria-selected={tab === t.id}
                                onClick={() => setTab(t.id)}
                                className={`flex-1 rounded-full py-1 text-[11px] outline-none transition focus-visible:ring-2 focus-visible:ring-pill-accent/60 ${
                                    tab === t.id ? "bg-pill-fg/15 font-medium text-pill-fg" : "text-pill-fg/50 hover:text-pill-fg"
                                }`}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>

                    <div role="tabpanel" className="flex flex-col gap-3">
                        {tab === "color" && <ColorTab state={state} catalog={catalog} />}
                        {tab === "scenes" && <ScenesTab state={state} catalog={catalog} />}
                        {tab === "effects" && <EffectsTab state={state} catalog={catalog} />}
                        {tab === "more" && <MoreTab state={state} />}
                    </div>

                    {error && <p className="px-1 text-[10px] text-red-400" role="status">{error}</p>}
                    {!error && isOpen && runningName(state, catalog) && tab !== "effects" && (
                        <p className="px-1 text-[10px] text-pill-fg/40">En marcha: {runningName(state, catalog)}</p>
                    )}
                </div>
            }
        />
    );
}
