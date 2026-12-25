import { useContext, type Key, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { Button, Slider, Switch, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useScreenPanelStore, type ScreenSection } from "@/stores/screen-panel.store";
import { MovedHints, PageActionsSlot } from "./settings-context";

// Piezas comunes de las secciones de configuración (ScreenPanel)

/** Los botones de la página, en la cabecera de Configuración (ver settings-context.ts) */
export function PageActions({ children }: { children: ReactNode }) {
    const slot = useContext(PageActionsSlot);
    return slot ? createPortal(children, slot) : null;
}

// «Antes en …»: solo mientras la página es nueva para ti
function MovedNote({ from, className = "" }: { from?: string; className?: string }) {
    const show = useContext(MovedHints);
    if (!from || !show) return null;
    return <span className={`text-[10px] text-pill-accent ${className}`}>Antes en {from}</span>;
}

export function SettingsGroup({ title, action, from, children }: {
    title: string;
    action?: ReactNode;
    /** Grupo que vino entero de otra sección */
    from?: string;
    children: ReactNode;
}) {
    return (
        <section className="flex flex-col gap-1.5">
            <div className="flex min-h-5 items-center justify-between gap-3 px-1">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-pill-fg/50">{title}</h3>
                <div className="flex items-center gap-2">
                    <MovedNote from={from} />
                    {action}
                </div>
            </div>
            <div className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">{children}</div>
        </section>
    );
}

export function SettingsRow({ label, hint, icon: Icon, isDisabled, from, children }: {
    label: string;
    hint?: string;
    icon?: LucideIcon;
    isDisabled?: boolean;
    /** Ajuste que vino de otra sección */
    from?: string;
    children?: ReactNode;
}) {
    return (
        <div
            className={`flex min-h-13 items-center justify-between gap-3 px-3 py-2 text-xs transition-opacity ${
                isDisabled ? "opacity-40" : ""
            }`}
        >
            <div className="flex min-w-0 items-center gap-2.5">
                {Icon && (
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-pill-fg/5 text-pill-fg/60">
                        <Icon className="size-3.5" />
                    </span>
                )}
                <div className="min-w-0">
                    <p className="truncate text-pill-fg/85">{label}</p>
                    {hint && <p className="truncate text-[10px] text-pill-fg/45">{hint}</p>}
                    <MovedNote from={from} className="block" />
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">{children}</div>
        </div>
    );
}

/** Botón que lleva a otra página de Configuración */
export function GoTo({ section, children = "Abrir" }: { section: ScreenSection; children?: ReactNode }) {
    return (
        <Button
            size="sm"
            variant="ghost"
            onPress={() => useScreenPanelStore.getState().setSection(section)}
            className="h-7 gap-1 px-2.5 text-xs text-pill-accent hover:text-pill-accent"
        >
            {children}
            <ArrowRight className="size-3" />
        </Button>
    );
}

// Selector de una sola opción (pastillas unidas)
export function Segmented<T extends string | number>({ value, options, onChange, isDisabled, label }: {
    value: T;
    options: { value: T; label: ReactNode }[];
    onChange: (value: T) => void;
    isDisabled?: boolean;
    label: string;
}) {
    const handleChange = (keys: Set<Key>) => {
        const [key] = keys;
        const option = options.find((o) => String(o.value) === String(key));
        if (option) onChange(option.value);
    };

    return (
        <ToggleButtonGroup
            aria-label={label}
            size="sm"
            selectionMode="single"
            disallowEmptySelection
            isDisabled={isDisabled}
            selectedKeys={[String(value)]}
            onSelectionChange={handleChange}
        >
            {options.map((o) => (
                <ToggleButton key={String(o.value)} id={String(o.value)} className="tabular-nums text-[11px]">
                    {o.label}
                </ToggleButton>
            ))}
        </ToggleButtonGroup>
    );
}

export function SettingsSwitch({ isSelected, onChange, label, isDisabled }: {
    isSelected: boolean;
    onChange: (value: boolean) => void;
    label: string;
    isDisabled?: boolean;
}) {
    return (
        <Switch size="sm" aria-label={label} isSelected={isSelected} onChange={onChange} isDisabled={isDisabled}>
            <Switch.Content>
                <Switch.Control>
                    <Switch.Thumb />
                </Switch.Control>
            </Switch.Content>
        </Switch>
    );
}

export function SettingsSlider({ value, onChange, label, minValue = 0, maxValue = 100, step = 1, format, isDisabled, className = "w-40" }: {
    value: number;
    onChange: (value: number) => void;
    label: string;
    minValue?: number;
    maxValue?: number;
    step?: number;
    format?: (value: number) => string;
    isDisabled?: boolean;
    className?: string;
}) {
    return (
        <div className={`flex items-center gap-3 ${className}`}>
            <Slider
                aria-label={label}
                value={value}
                minValue={minValue}
                maxValue={maxValue}
                step={step}
                isDisabled={isDisabled}
                onChange={(v) => onChange(Array.isArray(v) ? v[0] : v)}
                className="min-w-0 flex-1"
            >
                <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                </Slider.Track>
            </Slider>
            <span className="min-w-9 whitespace-nowrap text-right text-[11px] tabular-nums text-pill-fg/40">
                {format ? format(value) : value}
            </span>
        </div>
    );
}

export function ResetButton({ onPress }: { onPress: () => void }) {
    return (
        <Button variant="ghost" size="sm" onPress={onPress} className="h-7 gap-1 px-2.5 text-xs text-pill-fg/60 hover:text-pill-fg">
            <RotateCcw className="size-3" />
            Restablecer
        </Button>
    );
}
