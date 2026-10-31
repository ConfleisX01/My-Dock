"use client";

import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { es } from "react-day-picker/locale";
import PillContainer from "../components/Pill";
import { useNow } from "../hooks/useNow";
import { Calendar } from "@/components/ui/calendar";

const shortDate = new Intl.DateTimeFormat("es-MX", {
    weekday: "short",
    day: "numeric",
    month: "short",
});

export function CalendarWidget() {
    const now = useNow();
    const [date, setDate] = useState<Date | undefined>(() => new Date());
    const [month, setMonth] = useState<Date>(() => new Date());

    return (
        <PillContainer
            id="calendar"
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
                    <Calendar
                        mode="single"
                        selected={date}
                        onSelect={setDate}
                        month={month}
                        onMonthChange={setMonth}
                        locale={es}
                        weekStartsOn={1}
                        showOutsideDays={false}
                        captionLayout="label"
                        className="bg-transparent p-0 text-sm"
                    />
                </div>
            }
        />
    );
}