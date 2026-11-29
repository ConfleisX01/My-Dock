import { SectionHeader } from "./SectionHeader";

// Maquetado de una sección aún sin implementar: muestra las opciones previstas sin control real
export function PlaceholderSection({ title, description, options }: {
    title: string;
    description: string;
    options: string[];
}) {
    return (
        <div className="flex flex-col gap-3">
            <SectionHeader title={title} description={description} />

            <div className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">
                {options.map((label) => (
                    <div key={label} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                        <span className="text-pill-fg/70">{label}</span>
                        <span className="h-4 w-16 rounded-full bg-pill-fg/10" />
                    </div>
                ))}
            </div>

            <p className="text-center text-[11px] text-pill-fg/30">Próximamente</p>
        </div>
    );
}
