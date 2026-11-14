export default function ClockWidget() {
    return (
        <div className="flex flex-col gap-2 pl-2">
            <span className="text-[148px] font-extralight leading-[0.9] tracking-[-0.05em] text-zinc-50 tabular-nums">
                23:49
            </span>
            <span className="text-2xl text-zinc-300">martes, 10 de noviembre</span>
            <span className="text-sm text-zinc-400">Semana 46 · Alarma 7:00</span>
        </div>
    )
}
