import { useState, type SubmitEvent } from "react";
import { addDays, format, isBefore, isToday, isTomorrow, parseISO, startOfToday } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarDays, Check, Plus, Trash2 } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTodo, type Task } from "@/hooks/useTodo";
import { SectionHeader } from "./SectionHeader";

interface TodoSectionProps {
    title: string;
    description: string;
}

// Las fechas se guardan como "YYYY-MM-DD" (ver todo.store)
const toDueDate = (d: Date) => format(d, "yyyy-MM-dd");

function formatDue(dueDate: string) {
    const d = parseISO(dueDate);
    if (isToday(d)) return "Hoy";
    if (isTomorrow(d)) return "Mañana";
    return format(d, "d MMM", { locale: es });
}

// Contenido del popover de fecha: calendario y atajos rápidos
function DuePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const selected = value ? parseISO(value) : undefined;
    const pick = (d: Date | undefined) => onChange(d ? toDueDate(d) : "");

    return (
        <div className="flex flex-col items-center gap-2">
            <Calendar
                mode="single"
                selected={selected}
                onSelect={pick}
                defaultMonth={selected}
                disabled={{ before: startOfToday() }}
                locale={es}
                weekStartsOn={1}
                showOutsideDays={false}
                className="bg-transparent p-0 text-xs"
            />
            <div className="flex w-full gap-1 text-[11px]">
                {[
                    { label: "Hoy", date: startOfToday() },
                    { label: "Mañana", date: addDays(startOfToday(), 1) },
                ].map(({ label, date }) => (
                    <button
                        key={label}
                        type="button"
                        onClick={() => pick(date)}
                        className="flex-1 rounded-lg px-2 py-1 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        {label}
                    </button>
                ))}
                {value && (
                    <button
                        type="button"
                        onClick={() => pick(undefined)}
                        className="flex-1 rounded-lg px-2 py-1 text-white/60 transition-colors hover:bg-white/10 hover:text-red-400"
                    >
                        Sin fecha
                    </button>
                )}
            </div>
        </div>
    );
}

function TaskItem({ task, onToggle, onRemove }: { task: Task; onToggle: () => void; onRemove: () => void }) {
    const overdue = !task.done && !!task.dueDate && isBefore(parseISO(task.dueDate), startOfToday());

    return (
        <li className="group flex items-center gap-2 px-3 py-2 text-xs">
            <button
                type="button"
                onClick={onToggle}
                aria-label={task.done ? "Marcar como pendiente" : "Marcar como completada"}
                className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    task.done ? "border-white/60 bg-white/60 text-black" : "border-white/30 hover:border-white/60"
                }`}
            >
                {task.done && <Check className="size-3" strokeWidth={3} />}
            </button>

            <span className={`min-w-0 flex-1 truncate ${task.done ? "text-white/30 line-through" : "text-white/80"}`}>
                {task.title}
            </span>

            {task.dueDate && (
                <span className={`shrink-0 text-[10px] ${overdue ? "text-red-400" : "text-white/40"}`}>
                    {formatDue(task.dueDate)}
                </span>
            )}

            <button
                type="button"
                onClick={onRemove}
                aria-label="Eliminar tarea"
                className="shrink-0 text-white/30 opacity-0 transition hover:text-red-400 group-hover:opacity-100 focus-visible:opacity-100"
            >
                <Trash2 className="size-3.5" />
            </button>
        </li>
    );
}

export function TodoSection({ title, description }: TodoSectionProps) {
    const [taskTitle, setTaskTitle] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [pickerOpen, setPickerOpen] = useState(false);

    const { tasks, pendingCount, completedCount, addTask, toggleTask, removeTask, clearCompleted } = useTodo();

    const handleSubmit = (e: SubmitEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (addTask(taskTitle, dueDate)) {
            setTaskTitle("");
            setDueDate("");
            setPickerOpen(false);
        }
    };

    const changeDueDate = (value: string) => {
        setDueDate(value);
        setPickerOpen(false);
    };

    return (
        <div className="flex flex-col gap-3">
            <SectionHeader title={title} description={description} />

            <form onSubmit={handleSubmit} className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5">
                    <InputGroup className="min-w-0 flex-1">
                        <InputGroupInput
                            placeholder="Hoy toca..."
                            value={taskTitle}
                            onChange={(e) => setTaskTitle(e.target.value)}
                        />
                        <InputGroupAddon align="inline-end">
                            <InputGroupButton type="submit" size="icon-xs" disabled={!taskTitle.trim()} title="Añadir tarea">
                                <Plus />
                            </InputGroupButton>
                        </InputGroupAddon>
                    </InputGroup>

                    <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                        <PopoverTrigger
                            type="button"
                            title={dueDate ? "Cambiar fecha" : "Añadir fecha"}
                            className={`flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs transition-colors ${
                                pickerOpen || dueDate
                                    ? "border-white/20 bg-white/10 text-white"
                                    : "border-input text-white/60 hover:bg-white/5 hover:text-white"
                            }`}
                        >
                            <CalendarDays className="size-3.5" />
                            {dueDate && formatDue(dueDate)}
                        </PopoverTrigger>

                        {/* Se renderiza en un portal fuera de la píldora: data-interactive hace que
                            useClickThrough deje pasar los clics, y los colores siguen el tema de la píldora */}
                        <PopoverContent
                            data-interactive
                            align="end"
                            sideOffset={6}
                            className="w-auto cursor-default rounded-2xl border border-(--pill-border) bg-(--pill-bg) p-2 text-(--pill-fg) ring-0 backdrop-blur-xl"
                        >
                            <DuePicker value={dueDate} onChange={changeDueDate} />
                        </PopoverContent>
                    </Popover>
                </div>
            </form>

            {tasks.length === 0 ? (
                <p className="py-6 text-center text-[11px] text-white/30">Sin tareas pendientes</p>
            ) : (
                <>
                    <ul className="flex flex-col divide-y divide-white/5 rounded-xl bg-white/5">
                        {tasks.map((task) => (
                            <TaskItem
                                key={task.id}
                                task={task}
                                onToggle={() => toggleTask(task.id)}
                                onRemove={() => removeTask(task.id)}
                            />
                        ))}
                    </ul>

                    <div className="flex items-center justify-between text-[11px] text-white/40">
                        <span>
                            {pendingCount} {pendingCount === 1 ? "pendiente" : "pendientes"}
                        </span>
                        {completedCount > 0 && (
                            <button type="button" onClick={clearCompleted} className="hover:text-white">
                                Limpiar completadas
                            </button>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
