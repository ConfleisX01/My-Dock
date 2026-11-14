import { Button } from "@/components/ui/button"

const RADIUS = 74
const CIRCUMFERENCE = 2 * Math.PI * RADIUS // ≈ 465
const progress = 0.75 // 18:42 restantes de 25:00

export default function FocusTimerWidget() {
    return (
        <div className="flex h-full items-center gap-6">
            <div className="relative size-[168px] shrink-0">
                <svg viewBox="0 0 168 168" className="size-full -rotate-90" aria-hidden>
                    <circle cx="84" cy="84" r={RADIUS} fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="10" />
                    <circle
                        cx="84"
                        cy="84"
                        r={RADIUS}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${CIRCUMFERENCE * progress} ${CIRCUMFERENCE}`}
                        className="text-zinc-200"
                    />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[38px] font-light tracking-tight text-zinc-50 tabular-nums">18:42</span>
                    <span className="text-xs text-zinc-400">de 25:00</span>
                </div>
            </div>

            <div className="flex flex-1 flex-col gap-2">
                <Button className="h-10 bg-zinc-200 text-zinc-950 hover:bg-white">Pausar</Button>
                <Button variant="ghost" className="h-10 bg-white/5">+5 min</Button>
                <Button variant="ghost" className="h-10 text-zinc-400">Reiniciar</Button>
            </div>
        </div>
    )
}
