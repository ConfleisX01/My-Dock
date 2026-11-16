import { Calendar, type CalendarProps } from "@heroui/react";
import type { DateValue } from "@internationalized/date";

type DateCalendarProps<T extends DateValue> = Omit<CalendarProps<T>, "children">;

// Calendario de HeroUI ya compuesto (encabezado con flechas + rejilla de días).
// El idioma lo toma del I18nProvider de main.tsx.
export function DateCalendar<T extends DateValue>(props: DateCalendarProps<T>) {
    return (
        <Calendar<T> {...props}>
            <Calendar.Header>
                <Calendar.Heading className="capitalize" />
                <Calendar.NavButton slot="previous" />
                <Calendar.NavButton slot="next" />
            </Calendar.Header>
            <Calendar.Grid>
                <Calendar.GridHeader>
                    {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                </Calendar.GridHeader>
                <Calendar.GridBody>
                    {(date) => <Calendar.Cell date={date} />}
                </Calendar.GridBody>
            </Calendar.Grid>
        </Calendar>
    );
}
