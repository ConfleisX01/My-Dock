import { AlarmClock, Component, ListTodo, StickyNote, Timer } from "lucide-react";
import { PillContainer } from "@/components/PillContainer";
import { SectionedPanel, type PanelSection } from "@/components/SectionedPanel";
import { PlaceholderSection } from "@/components/sections/PlaceholderSection";
import { TimerSection } from "@/components/sections/TimerSection";
import { TodoSection } from "@/components/sections/TodoSection";
import { useProductivityStore } from "@/stores/productivity.store";

const SECTIONS: PanelSection[] = [
    {
        id: "todo",
        label: "TODO",
        icon: ListTodo,
        component: () => (
            <TodoSection title={"TODO"} description={"Lista de tareas"} />
        ),
    },
    { id: "timer", label: "Temporizador", icon: Timer, component: TimerSection },
    {
        id: "notes",
        label: "Notas",
        icon: StickyNote,
        component: () => (
            <PlaceholderSection
                title="Notas"
                description="Apuntes rápidos"
                options={["Nueva nota", "Recientes"]}
            />
        ),
    },
    {
        id: "reminders",
        label: "Recordatorios",
        icon: AlarmClock,
        component: () => (
            <PlaceholderSection
                title="Recordatorios"
                description="Avisos programados"
                options={["Nuevo recordatorio", "Próximos", "Pasados"]}
            />
        ),
    },
];

export function ProductivityWidget() {
    const section = useProductivityStore((s) => s.section);
    const setSection = useProductivityStore((s) => s.setSection);

    return (
        <PillContainer
            id="productivity"
            label="Productividad"
            circular
            collapsed={<Component className="w-5" />}
            compact={<Component className="w-5" />}
            expanded={<SectionedPanel title="Productividad" sections={SECTIONS} activeId={section} onSelect={setSection} />}
        />
    );
}
