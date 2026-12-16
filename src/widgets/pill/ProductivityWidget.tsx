import { AlarmClock, Component, ListTodo, PackagePlus, StickyNote, Timer } from "lucide-react";
import { ProductivityPeek } from "./peeks";
import { PillContainer } from "@/components/PillContainer";
import { SectionedPanel, type PanelSection } from "@/components/SectionedPanel";
import { AppInboxSection } from "@/components/sections/AppInboxSection";
import { NotesSection } from "@/components/sections/NotesSection";
import { RemindersSection } from "@/components/sections/RemindersSection";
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
    { id: "notes", label: "Notas", icon: StickyNote, component: NotesSection },
    { id: "reminders", label: "Recordatorios", icon: AlarmClock, component: RemindersSection },
    { id: "apps", label: "Apps por probar", icon: PackagePlus, component: AppInboxSection },
];

export function ProductivityWidget() {
    const section = useProductivityStore((s) => s.section);
    const setSection = useProductivityStore((s) => s.setSection);

    return (
        <PillContainer
            id="productivity"
            peek={<ProductivityPeek />}
            label="Productividad"
            circular
            collapsed={<Component className="w-5" />}
            compact={<Component className="w-5" />}
            expanded={<SectionedPanel title="Productividad" sections={SECTIONS} activeId={section} onSelect={setSection} />}
        />
    );
}
