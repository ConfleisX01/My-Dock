import { Moon } from "lucide-react"

const hours = [
    { time: "00h", temp: 16 },
    { time: "02h", temp: 15 },
    { time: "04h", temp: 14 },
    { time: "06h", temp: 13 },
]

export default function WeatherWidget() {
    return (
        <div className="flex h-full flex-col justify-between">
            <div className="flex items-center justify-between">
                <span className="text-6xl font-light leading-none tracking-tighter text-zinc-50">18°</span>
                <Moon className="size-9 text-zinc-200" strokeWidth={1.5} aria-hidden />
            </div>

            <div className="flex flex-col gap-1">
                <span className="font-medium text-zinc-100">Despejado</span>
                <span className="text-sm text-zinc-400">↑22° ↓12° · Viento 8 km/h</span>
            </div>

            <div className="flex justify-between border-t border-white/10 pt-2.5">
                {hours.map((h) => (
                    <div key={h.time} className="flex flex-col items-center gap-0.5 text-xs">
                        <span className="text-zinc-400">{h.time}</span>
                        <span className="text-zinc-200">{h.temp}°</span>
                    </div>
                ))}
            </div>
        </div>
    )
}
