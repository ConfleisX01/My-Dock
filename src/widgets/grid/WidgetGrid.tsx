import { Button } from "@/components/ui/button"
import { ChevronLeft, ChevronRight, Cpu, Gamepad2, Timer } from "lucide-react"
import { GridCard } from "@/components/GridCard"
import { CalendarTile } from "./CalendarTile"
import { ClockTile } from "./ClockTile"
import { FocusTimerTile } from "./FocusTimerTile"
import { MediaTile } from "./MediaTile"
import { NotificationHistoryTile } from "./NotificationHistoryTile"
import { QuickTogglesTile } from "./QuickTogglesTile"
import { SteamTile } from "./SteamTile"
import { SystemTile } from "./SystemTile"
import { WeatherTile } from "./WeatherTile"

// Medidas de referencia en un monitor vertical de 1080×1920
// (barra de píldoras de 64 px arriba, 16 px de margen):
// col-span-1 ≈ 250 px · col-span-2 ≈ 516 px · col-span-3 ≈ 782 px · col-span-4 = 1048 px · cada fila ≈ 293 px
export function WidgetGrid() {
    return (
        <div className="grid h-full w-full grid-cols-4 grid-rows-6 gap-4">
            {/* Fila 1 */}
            <GridCard variant="transparent" colSpan={3} bodyClassName="justify-center">
                <ClockTile />
            </GridCard>
            <GridCard title="Clima" colSpan={1}>
                <WeatherTile />
            </GridCard>

            {/* Fila 2: sin título, la portada ocupa todo el alto */}
            <GridCard colSpan={4} bodyClassName="flex-row gap-5">
                <MediaTile />
            </GridCard>

            {/* Fila 3 */}
            <GridCard
                title="Noviembre 2026"
                colSpan={2}
                action={
                    <>
                        <Button variant="ghost" size="icon" className="size-8" aria-label="Mes anterior">
                            <ChevronLeft className="size-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label="Mes siguiente">
                            <ChevronRight className="size-4" />
                        </Button>
                    </>
                }
            >
                <CalendarTile />
            </GridCard>
            <GridCard title="Sistema" subtitle="hace 2 s" icon={<Cpu />} colSpan={2}>
                <SystemTile />
            </GridCard>

            {/* Fila 4 */}
            <GridCard
                title="Jugar"
                icon={<Gamepad2 />}
                colSpan={4}
                action={<Button variant="ghost" size="sm">Ver biblioteca</Button>}
            >
                <SteamTile />
            </GridCard>

            {/* Fila 5 */}
            <GridCard title="Accesos rápidos" colSpan={2}>
                <QuickTogglesTile />
            </GridCard>
            <GridCard title="Enfoque" subtitle="Sesión 2 de 4" icon={<Timer />} colSpan={2}>
                <FocusTimerTile />
            </GridCard>

            {/* Fila 6 */}
            <GridCard
                title="Notificaciones"
                colSpan={4}
                action={<Button variant="ghost" size="sm">Limpiar todo</Button>}
            >
                <NotificationHistoryTile />
            </GridCard>
        </div>
    )
}
