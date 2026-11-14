const stats = [
    { label: "CPU", value: "23 % · 48 °C", percent: 23 },
    { label: "GPU", value: "41 % · 54 °C", percent: 41 },
    { label: "RAM", value: "12,4 / 32 GB", percent: 39 },
    { label: "Disco C:", value: "612 / 1000 GB", percent: 61 },
]

export default function SystemWidget() {
    return (
        <div className="flex h-full flex-col justify-between">
            {stats.map((s) => (
                <div key={s.label} className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-sm">
                        <span className="font-medium text-zinc-100">{s.label}</span>
                        <span className="text-zinc-400 tabular-nums">{s.value}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10">
                        <div className="h-1.5 rounded-full bg-zinc-200" style={{ width: `${s.percent}%` }} />
                    </div>
                </div>
            ))}
        </div>
    )
}
