import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";


const timeFormatter = new Intl.DateTimeFormat("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
});

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
    weekday: "short",
    day: "numeric",
    month: "short",
});

export function ClockWidget() {
    const [now, setNow] = useState(() => new Date());
    const time = timeFormatter.format(now);
    const date = dateFormatter.format(now);

    useEffect(() => {
        let interval: number | undefined;
        const firstTick = window.setTimeout(() => {
            setNow(new Date());
            interval = window.setInterval(() => setNow(new Date()), 1_000);
        }, 1_000 - (Date.now() % 1_000));

        return () => {
            window.clearTimeout(firstTick);
            if (interval !== undefined) window.clearInterval(interval);
        };
    }, []);

    return (
        <div
            role="group"
            aria-label={`Hora actual: ${time}, ${date}`}
            className="flex items-center gap-3 mx-2"
        >
            <Clock3 aria-hidden="true" className="size-4" />

            <span className="flex flex-col items-start leading-none">
                <time dateTime={now.toISOString()} className="text-[12px] font-semibold tracking-[0.04em] tabular-nums">
                    {time.slice(0, 5)}
                </time>
            </span>
        </div>
    );
}
