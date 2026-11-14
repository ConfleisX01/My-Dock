import { cn } from "cn"

const WEEKDAYS = ["L", "M", "M", "J", "V", "S", "D"]

// Noviembre 2026 empieza en domingo → 6 huecos con semana iniciando en lunes
const OFFSET = 6
const DAYS_IN_MONTH = 30
const TODAY = 10

const cells = Array.from({ length: 42 }, (_, i) => {
    const day = i - OFFSET + 1
    return day >= 1 && day <= DAYS_IN_MONTH ? day : null
})

export default function CalendarWidget() {
    return (
        <div className="flex h-full flex-col gap-1">
            <div className="grid grid-cols-7 pb-0.5 text-center text-xs font-semibold text-zinc-400">
                {WEEKDAYS.map((d, i) => (
                    <span key={i}>{d}</span>
                ))}
            </div>

            <div className="grid flex-1 grid-cols-7 grid-rows-6 gap-0.5">
                {cells.map((day, i) => (
                    <div key={i} className="flex items-center justify-center">
                        {day && (
                            <span
                                className={cn(
                                    "flex h-7 w-[30px] items-center justify-center rounded-md text-sm font-medium tabular-nums",
                                    day === TODAY && "bg-zinc-200 font-bold text-zinc-950",
                                    day < TODAY && "text-zinc-500",
                                    day > TODAY && "text-zinc-200",
                                )}
                            >
                                {day}
                            </span>
                        )}
                    </div>
                ))}
            </div>
        </div>
    )
}
