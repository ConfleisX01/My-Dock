import type { LucideIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { Button } from "@heroui/react";

export interface PanelSection {
    id: string;
    label: string;
    icon: LucideIcon;
    component: ComponentType;
}

// Panel con una lista de secciones a la izquierda y el contenido de la sección activa a la derecha
export function SectionedPanel({ title, sections }: { title: string; sections: PanelSection[] }) {
    const [activeId, setActiveId] = useState(sections[0].id);
    const Active = (sections.find((s) => s.id === activeId) ?? sections[0]).component;

    return (
        // Evita que los clics dentro del panel cierren la píldora
        <div className="flex h-80 w-[460px] cursor-default" onClick={(e) => e.stopPropagation()}>
            <nav className="flex w-36 shrink-0 flex-col gap-0.5 border-r border-white/10 pr-2">
                <p className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wide text-white/40">
                    {title}
                </p>
                {sections.map(({ id, label, icon: Icon }) => (
                    <Button
                        key={id}
                        variant="ghost"
                        size="sm"
                        fullWidth
                        onPress={() => setActiveId(id)}
                        className={`h-auto justify-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-normal transition-colors ${
                            id === activeId ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5 hover:text-white"
                        }`}
                    >
                        <Icon className="size-3.5 shrink-0" />
                        {label}
                    </Button>
                ))}
            </nav>

            <div className="min-w-0 flex-1 overflow-y-auto pl-4 pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.2)_transparent]">
                <Active />
            </div>
        </div>
    );
}
