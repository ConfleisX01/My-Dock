import { Calendar, type CalendarProps } from "@heroui/react";
import type { DateValue } from "@internationalized/date";

type DateCalendarProps<T extends DateValue> = Omit<CalendarProps<T>, "children"> & {
    // Días con algo (eventos): llevan un punto debajo del número
    marked?: (date: DateValue) => boolean;
};

// Calendario de HeroUI ya compuesto (encabezado con flechas + rejilla de días).
// El idioma lo toma del I18nProvider de main.tsx.
export function DateCalendar<T extends DateValue>({ marked, ...props }: DateCalendarProps<T>) {
    return (
        <Calendar<T> {...props}>
            <Calendar.Header>
                {/* Solo la primera letra: "capitalize" daría "Diciembre De 2026" */}
                <Calendar.Heading className="first-letter:uppercase" />
                <Calendar.NavButton slot="previous" />
                <Calendar.NavButton slot="next" />
            </Calendar.Header>
            <Calendar.Grid>
                <Calendar.GridHeader>
                    {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                </Calendar.GridHeader>
                <Calendar.GridBody>
                    {(date) => (
                        <Calendar.Cell date={date}>
                            {({ formattedDate }) => (
                                <>
                                    {formattedDate}
                                    {marked?.(date) && <Calendar.CellIndicator />}
                                </>
                            )}
                        </Calendar.Cell>
                    )}
                </Calendar.GridBody>
            </Calendar.Grid>
        </Calendar>
    );
}
