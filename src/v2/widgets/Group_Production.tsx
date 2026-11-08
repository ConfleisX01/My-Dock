"use client";

import { AlarmClock, Component, ListTodo, StickyNote } from "lucide-react";
import PillContainer from "../components/Pill";
import { SectionedPanel, type PanelSection } from "../components/SectionedPanel";
import { PlaceholderSection } from "../settings/sections/PlaceholderSection";
import TODOSection from "../settings/sections/TODOSection";

const SECTIONS: PanelSection[] = [
    {
        id: "todo",
        label: "TODO",
        icon: ListTodo,
        component: () => (
            <TODOSection title={"TODO"} description={"Lista de tareas"} />
        ),
    },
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

export function GroupProductionWidget() {
    return (
        <PillContainer
            id="group-production"
            circular
            autoCloseMs={0} // no cerrar mientras se escribe una tarea o se elige una fecha
            collapsed={<Component className="w-5" />}
            compact={<Component className="w-5" />}
            expanded={<SectionedPanel title="Productividad" sections={SECTIONS} />}
        />
    );
}
