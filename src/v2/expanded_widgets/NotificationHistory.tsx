import { Check } from "lucide-react"

const notifications = [
    { id: 1, initial: "#", color: "bg-[#3C3F8F]", title: "Carlos", app: "Discord", body: "Ya subí el build nuevo, pruébalo cuando puedas.", time: "ahora" },
    { id: 2, initial: "A", color: "bg-[#2F6B52]", title: "Ana López", app: "WhatsApp", body: "¿Sigue en pie lo de mañana?", time: "12 min" },
    { id: 3, initial: "S", color: "bg-[#1F3F63]", title: "Descarga completada", app: "Steam", body: "Hades II está listo para jugar.", time: "1 h" },
    { id: 4, initial: "W", color: "bg-zinc-700", title: "Windows Update", app: "Sistema", body: "Reinicio pendiente para instalar actualizaciones.", time: "3 h" },
]

export default function NotificationHistory() {
    if (notifications.length === 0) {
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-zinc-400">
                <Check className="size-7 text-zinc-500" aria-hidden />
                <span className="text-sm">Estás al día</span>
            </div>
        )
    }

    return (
        <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {notifications.map((n) => (
                <li key={n.id} className="flex h-[52px] shrink-0 items-center gap-3 border-t border-white/5">
                    <span
                        aria-hidden
                        className={`flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white ${n.color}`}
                    >
                        {n.initial}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm font-semibold text-zinc-100">
                            {n.title} <span className="font-normal text-zinc-400">· {n.app}</span>
                        </span>
                        <span className="truncate text-sm text-zinc-300">{n.body}</span>
                    </div>
                    <span className="shrink-0 text-xs text-zinc-400">{n.time}</span>
                </li>
            ))}
        </ul>
    )
}
