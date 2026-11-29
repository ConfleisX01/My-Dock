import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { getLocalTimeZone, today } from "@internationalized/date";
import { PillContainer } from "@/components/PillContainer";
import { DateCalendar } from "@/components/DateCalendar";
import { useNow } from "@/hooks/useNow";

const shortDate = new Intl.DateTimeFormat("es-MX", {
    weekday: "short",
    day: "numeric",
    month: "short",
});

export function CalendarWidget() {
    const now = useNow("day"); // solo muestra la fecha
    const [date, setDate] = useState(() => today(getLocalTimeZone()));

    return (
        <PillContainer
            id="calendar"
            label={`Calendario, ${shortDate.format(now)}`}
            compact={<CalendarIcon className="w-5" />}
            collapsed={
                <div className="flex items-center gap-2">
                    <CalendarIcon className="w-5" />
                    <small className="capitalize tabular-nums">
                        {now ? shortDate.format(now) : "--"}
                    </small>
                </div>
            }
            expanded={
                <div
                    className="flex cursor-default flex-col items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                >
                    <DateCalendar
                        aria-label="Calendario"
                        value={date}
                        onChange={setDate}
                        firstDayOfWeek="mon"
                        className="bg-transparent p-0 text-sm"
                    />
                </div>
            }
        />
    );
}
