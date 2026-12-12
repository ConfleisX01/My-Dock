import type { Key, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { RotateCcw } from "lucide-react";
import { Button, Slider, Switch, ToggleButton, ToggleButtonGroup } from "@heroui/react";

// Piezas comunes de las secciones de configuración (ScreenPanel)

export function SettingsGroup({ title, action, children }: {
    title: string;
    action?: ReactNode;
    children: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex min-h-5 items-center justify-between px-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-pill-fg/40">{title}</p>
                {action}
            </div>
            <div className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">{children}</div>
        </div>
    );
}

export function SettingsRow({ label, hint, icon: Icon, isDisabled, children }: {
    label: string;
    hint?: string;
    icon?: LucideIcon;
    isDisabled?: boolean;
    children?: ReactNode;
}) {
    return (
        <div
            className={`flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-xs transition-opacity ${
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
                    <p className="truncate text-pill-fg/80">{label}</p>
                    {hint && <p className="truncate text-[10px] text-pill-fg/35">{hint}</p>}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">{children}</div>
        </div>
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
            <span className="w-9 text-right text-[11px] tabular-nums text-pill-fg/40">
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
