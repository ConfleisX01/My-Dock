import { Calendar1 } from "lucide-react";
import { useEffect, useState } from "react";

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
    weekday: "short",
    day: "numeric",
    month: "short",
});

const accessibleDateFormatter = new Intl.DateTimeFormat("es-MX", {
    dateStyle: "full",
});

function toLocalDateTime(date: Date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

export function DateWidget() {
    const [now, setNow] = useState(() => new Date());
    const date = dateFormatter.format(now);
    const fullDate = accessibleDateFormatter.format(now);

    useEffect(() => {
        let timeoutId: number | undefined;

        const scheduleNextDateUpdate = () => {
            const current = new Date();
            const nextMidnight = new Date(
                current.getFullYear(),
                current.getMonth(),
                current.getDate() + 1,
            );

            timeoutId = window.setTimeout(() => {
                setNow(new Date());
                scheduleNextDateUpdate();
            }, nextMidnight.getTime() - current.getTime() + 50);
        };

        scheduleNextDateUpdate();
        return () => {
            if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        };
    }, []);

    return (
        <div className="mx-2 flex items-center gap-3">
            <Calendar1 aria-hidden="true" className="size-4" />

            <span className="flex flex-col items-start leading-none">
                <time
                    dateTime={toLocalDateTime(now)}
                    aria-label={fullDate}
                    className="text-[12px] font-semibold tracking-[0.04em] tabular-nums"
                >
                    {date}
                </time>
            </span>
        </div>
    );
}
