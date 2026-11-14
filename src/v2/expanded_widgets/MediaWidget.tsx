import { Button } from "@/components/ui/button"
import { Headphones, Music, Pause, Repeat, Shuffle, SkipBack, SkipForward, Volume2 } from "lucide-react"

export default function MediaWidget() {
    return (
        <>
            {/* Portada: cuadrada, ocupa todo el alto disponible */}
            <div className="flex aspect-square h-full shrink-0 items-center justify-center rounded-lg border border-white/5 bg-zinc-800">
                <Music className="size-14 text-zinc-500" strokeWidth={1.4} aria-hidden />
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                        <span className="text-xs font-medium text-zinc-400">Reproduciendo</span>
                        <span className="truncate text-4xl font-bold tracking-tight text-zinc-50">urbanisation</span>
                        <span className="truncate text-base text-zinc-400">Artista · Álbum</span>
                    </div>
                    <Button variant="ghost" size="sm" className="shrink-0 gap-1.5">
                        <Headphones className="size-4" aria-hidden />
                        Auriculares
                    </Button>
                </div>

                <div className="flex flex-col gap-2">
                    <div className="h-1 rounded-full bg-white/10">
                        <div className="h-1 w-[45%] rounded-full bg-zinc-200" />
                    </div>
                    <div className="flex justify-between text-xs text-zinc-400 tabular-nums">
                        <span>1:42</span>
                        <span>3:48</span>
                    </div>
                </div>

                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <button type="button" aria-label="Aleatorio" className="flex size-10 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100">
                            <Shuffle className="size-[18px]" />
                        </button>
                        <button type="button" aria-label="Anterior" className="flex size-11 items-center justify-center rounded-full text-zinc-100 hover:bg-white/10">
                            <SkipBack className="size-5 fill-current" />
                        </button>
                        <button type="button" aria-label="Pausar" className="flex size-[52px] items-center justify-center rounded-full bg-zinc-200 text-zinc-950 hover:bg-white">
                            <Pause className="size-5 fill-current" />
                        </button>
                        <button type="button" aria-label="Siguiente" className="flex size-11 items-center justify-center rounded-full text-zinc-100 hover:bg-white/10">
                            <SkipForward className="size-5 fill-current" />
                        </button>
                        <button type="button" aria-label="Repetir" className="flex size-10 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100">
                            <Repeat className="size-[18px]" />
                        </button>
                    </div>

                    <div className="flex w-48 items-center gap-2.5">
                        <Volume2 className="size-[18px] text-zinc-400" aria-hidden />
                        <div className="h-1 flex-1 rounded-full bg-white/10">
                            <div className="h-1 w-[70%] rounded-full bg-zinc-300" />
                        </div>
                    </div>
                </div>
            </div>
        </>
    )
}
