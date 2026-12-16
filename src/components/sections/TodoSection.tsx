import { useMemo, useState, type SubmitEvent } from "react";
import { format, isBefore, isToday, isTomorrow, parseISO, startOfToday } from "date-fns";
import { es } from "date-fns/locale";
import { getLocalTimeZone, parseDate, today, type CalendarDate } from "@internationalized/date";
import { CalendarDays, Check, Plus, Trash2 } from "lucide-react";
import { Button, InputGroup, Popover } from "@heroui/react";
import { DateCalendar } from "@/components/DateCalendar";
import { usePillOwner } from "@/components/pill-owner";
import { useTodo, type Task } from "@/hooks/useTodo";
import { SectionHeader } from "./SectionHeader";

interface TodoSectionProps {
    title: string;
    description: string;
}

// Las fechas se guardan como "YYYY-MM-DD" (ver todo.store), que es justo el formato
// de CalendarDate.toString() / parseDate()
function formatDue(dueDate: string) {
    const d = parseISO(dueDate);
    if (isToday(d)) return "Hoy";
    if (isTomorrow(d)) return "Mañana";
    return format(d, "d MMM", { locale: es });
}

// Contenido del popover de fecha: calendario y atajos rápidos
function DuePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const selected = value ? parseDate(value) : null;
    const pick = (d: CalendarDate | null) => onChange(d ? d.toString() : "");
    // React Aria compara minValue por identidad: debe ser estable entre renders
    const todayDate = useMemo(() => today(getLocalTimeZone()), []);

    return (
        <div className="flex flex-col items-center gap-2">
            <DateCalendar
                aria-label="Fecha límite"
                value={selected}
                onChange={pick}
                minValue={todayDate}
                firstDayOfWeek="mon"
                className="bg-transparent p-0 text-xs"
            />
            <div className="flex w-full gap-1 text-[11px]">
                {[
                    { label: "Hoy", date: todayDate },
                    { label: "Mañana", date: todayDate.add({ days: 1 }) },
                ].map(({ label, date }) => (
                    <Button
                        key={label}
                        variant="ghost"
                        size="sm"
                        onPress={() => pick(date)}
                        className="h-7 flex-1 rounded-lg px-2 text-[11px] font-normal text-pill-fg/60 hover:bg-pill-fg/10 hover:text-pill-fg"
                    >
                        {label}
                    </Button>
                ))}
                {value && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onPress={() => pick(null)}
                        className="h-7 flex-1 rounded-lg px-2 text-[11px] font-normal text-pill-fg/60 hover:bg-pill-fg/10 hover:text-red-400"
                    >
                        Sin fecha
                    </Button>
                )}
            </div>
        </div>
    );
}

function TaskItem({ task, onToggle, onRemove }: { task: Task; onToggle: () => void; onRemove: () => void }) {
    const overdue = !task.done && !!task.dueDate && isBefore(parseISO(task.dueDate), startOfToday());

    return (
        <li className="group flex items-center gap-2 px-3 py-2 text-xs">
            <Button
                isIconOnly
                variant="ghost"
                onPress={onToggle}
                aria-label={task.done ? "Marcar como pendiente" : "Marcar como completada"}
                className={`size-4 min-w-0 shrink-0 rounded-full border p-0 transition-colors ${
                    task.done ? "border-pill-accent bg-pill-accent text-pill-on-accent hover:bg-pill-accent" : "border-pill-fg/30 hover:border-pill-accent"
                }`}
            >
                {task.done && <Check className="size-3" strokeWidth={3} />}
            </Button>

            <span className={`min-w-0 flex-1 truncate ${task.done ? "text-pill-fg/30 line-through" : "text-pill-fg/80"}`}>
                {task.title}
            </span>

            {task.dueDate && (
                <span className={`shrink-0 text-[10px] ${overdue ? "text-red-400" : "text-pill-fg/40"}`}>
                    {formatDue(task.dueDate)}
                </span>
            )}

            <Button
                isIconOnly
                variant="ghost"
                size="sm"
                onPress={onRemove}
                aria-label="Eliminar tarea"
                className="size-6 min-w-0 shrink-0 text-pill-fg/30 opacity-0 transition hover:text-red-400 group-hover:opacity-100 data-[focus-visible=true]:opacity-100"
            >
                <Trash2 className="size-3.5" />
            </Button>
        </li>
    );
}

export function TodoSection({ title, description }: TodoSectionProps) {
    const [taskTitle, setTaskTitle] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [pickerOpen, setPickerOpen] = useState(false);

    const { tasks, pendingCount, completedCount, addTask, toggleTask, removeTask, clearCompleted } = useTodo();
    // El selector de fecha vive en un portal: marcarlo como de la píldora evita que se cierre al usarlo
    const pillOwner = usePillOwner();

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
                        <InputGroup.Input
                            data-autofocus
                            aria-label="Nueva tarea"
                            placeholder="Hoy toca..."
                            value={taskTitle}
                            onChange={(e) => setTaskTitle(e.target.value)}
                        />
                        <InputGroup.Suffix>
                            <Button
                                type="submit"
                                variant="ghost"
                                size="sm"
                                isIconOnly
                                isDisabled={!taskTitle.trim()}
                                aria-label="Añadir tarea"
                            >
                                <Plus className="size-4" />
                            </Button>
                        </InputGroup.Suffix>
                    </InputGroup>

                    <Popover isOpen={pickerOpen} onOpenChange={setPickerOpen}>
                        <Button
                            variant="outline"
                            size="sm"
                            aria-label={dueDate ? "Cambiar fecha" : "Añadir fecha"}
                            className={`shrink-0 gap-1 px-2 text-xs ${
                                pickerOpen || dueDate
                                    ? "border-pill-fg/20 bg-pill-fg/10 text-pill-fg"
                                    : "text-pill-fg/60 hover:bg-pill-fg/5 hover:text-pill-fg"
                            }`}
                        >
                            <CalendarDays className="size-3.5" />
                            {dueDate && formatDue(dueDate)}
                        </Button>

                        {/* Se renderiza en un portal fuera de la píldora: data-interactive hace que
                            el click-through deje pasar los clics, pillOwner que cuente como parte de la
                            píldora (no se cierra al usarlo) y los colores siguen el tema de la píldora */}
                        <Popover.Content
                            data-interactive
                            {...pillOwner}
                            placement="bottom end"
                            offset={6}
                            className="pill-scope w-auto cursor-default rounded-2xl border border-(--pill-border) pill-surface p-2 text-(--pill-fg) backdrop-blur-xl"
                        >
                            <Popover.Dialog aria-label="Elegir fecha límite">
                                <DuePicker value={dueDate} onChange={changeDueDate} />
                            </Popover.Dialog>
                        </Popover.Content>
                    </Popover>
                </div>
            </form>

            {tasks.length === 0 ? (
                <p className="py-6 text-center text-[11px] text-pill-fg/30">Sin tareas pendientes</p>
            ) : (
                <>
                    <ul className="flex flex-col divide-y divide-pill-fg/5 rounded-xl bg-pill-fg/5">
                        {tasks.map((task) => (
                            <TaskItem
                                key={task.id}
                                task={task}
                                onToggle={() => toggleTask(task.id)}
                                onRemove={() => removeTask(task.id)}
                            />
                        ))}
                    </ul>

                    <div className="flex items-center justify-between text-[11px] text-pill-fg/40">
                        <span>
                            {pendingCount} {pendingCount === 1 ? "pendiente" : "pendientes"}
                        </span>
                        {completedCount > 0 && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onPress={clearCompleted}
                                className="h-6 px-2 text-[11px] font-normal text-pill-fg/40 hover:text-pill-fg"
                            >
                                Limpiar completadas
                            </Button>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
