import { Clock } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { useNow } from "@/hooks/useNow";
import { useWidgetsStore } from "@/stores/widgets.store";

const LOCALE = "es-MX";

const timeFormat = new Intl.DateTimeFormat(LOCALE, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

const secondsFormat = new Intl.DateTimeFormat(LOCALE, { second: "2-digit" });

export function ClockWidget() {
    // Los segundos solo se ven con la píldora abierta: contraída basta con un render por minuto
    const isOpen = useWidgetsStore((s) => s.activeId === "clock");
    const now = useNow(isOpen ? "second" : "minute");

    const parts = now ? timeFormat.formatToParts(now) : [];
    const hhmm = parts
        .filter((p) => ["hour", "literal", "minute"].includes(p.type))
        .map((p) => p.value)
        .join("")
        .trim();
    const period = parts.find((p) => p.type === "dayPeriod")?.value ?? "";

    return (
        <PillContainer
            id="clock"
            label={`Hora, ${hhmm} ${period}`}
            compact={<Clock className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    <Clock className="w-5" />
                    <small className="tabular-nums">
                        {hhmm} <span className="text-pill-fg/50">{period}</span>
                    </small>
                </div>
            }
            expanded={
                <div className="flex flex-col gap-1">
                    <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-semibold tabular-nums font-sans">
                            {hhmm || "--:--"}
                        </span>
                        <span className="text-sm tabular-nums text-pill-fg/40 font-sans">
                            {now ? secondsFormat.format(now) : "--"}
                        </span>
                        <span className="text-sm uppercase text-pill-fg/60 font-sans">{period}</span>
                    </div>
                </div>
            }
        />
    );
}