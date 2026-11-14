import { cn } from "cn"

const toggles = [
    { label: "No molestar", state: "Activado", active: true },
    { label: "Modo juego", state: "Desactivado", active: false },
    { label: "Luz nocturna", state: "Hasta las 7:00", active: true },
    { label: "Salida de audio", state: "Auriculares", active: true },
]

export default function QuickTogglesWidget() {
    return (
        <div className="grid h-full grid-cols-2 grid-rows-2 gap-2">
            {toggles.map((t) => (
                <button
                    key={t.label}
                    type="button"
                    aria-pressed={t.active}
                    className={cn(
                        "flex flex-col items-start justify-center gap-0.5 rounded-lg border border-white/5 px-3.5 text-left transition",
                        t.active ? "bg-zinc-200 text-zinc-950" : "bg-white/5 text-zinc-100 hover:bg-white/10",
                    )}
                >
                    <span className="text-[15px] font-semibold">{t.label}</span>
                    <span className="text-[13px] opacity-75">{t.state}</span>
                </button>
            ))}
        </div>
    )
}
