import { Play } from "lucide-react"

// Cuando conectes Steam, cambia `color` por la portada:
// https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_600x900.jpg
const games = [
    { name: "Hollow Knight", lastPlayed: "Jugado ayer", color: "bg-[#2E2E33]" },
    { name: "Elden Ring", lastPlayed: "Hace 3 días", color: "bg-[#36322C]" },
    { name: "Hades II", lastPlayed: "Hace 1 semana", color: "bg-[#3A2B2F]" },
    { name: "Celeste", lastPlayed: "Hace 2 semanas", color: "bg-[#2B3137]" },
    { name: "Stardew Valley", lastPlayed: "Hace 1 mes", color: "bg-[#2F3529]" },
]

export default function SteamWidget() {
    return (
        <div className="grid h-full grid-cols-5 gap-3">
            {games.map((g) => (
                <button
                    key={g.name}
                    type="button"
                    aria-label={`Jugar ${g.name}`}
                    className={`group flex min-h-0 flex-col items-start justify-between rounded-lg border border-white/5 p-3 text-left transition hover:border-white/20 ${g.color}`}
                >
                    <span className="flex size-8 items-center justify-center self-end rounded-full bg-black/50 opacity-70 transition group-hover:opacity-100">
                        <Play className="size-3 fill-zinc-100 text-zinc-100" aria-hidden />
                    </span>
                    <span className="flex flex-col gap-0.5">
                        <span className="text-[15px] font-semibold leading-tight text-zinc-100">{g.name}</span>
                        <span className="text-xs text-zinc-300">{g.lastPlayed}</span>
                    </span>
                </button>
            ))}
        </div>
    )
}
