import { Button } from "@/components/ui/button"
import { ChevronLeft, ChevronRight, Cpu, Gamepad2, Timer } from "lucide-react"
import Container from "../components/Container"
import CalendarWidget from "../expanded_widgets/CalendarWidget"
import ClockWidget from "../expanded_widgets/ClockWidget"
import FocusTimerWidget from "../expanded_widgets/FocusTimerWidget"
import MediaWidget from "../expanded_widgets/MediaWidget"
import NotificationHistory from "../expanded_widgets/NotificationHistory"
import QuickTogglesWidget from "../expanded_widgets/QuickTogglesWidget"
import SteamWidget from "../expanded_widgets/SteamWidget"
import SystemWidget from "../expanded_widgets/SystemWidget"
import WeatherWidget from "../expanded_widgets/WeatherWidget"

// Medidas de referencia en un monitor vertical de 1080×1920
// (barra de píldoras de 64 px arriba, 16 px de margen):
// col-span-1 ≈ 250 px · col-span-2 ≈ 516 px · col-span-3 ≈ 782 px · col-span-4 = 1048 px · cada fila ≈ 293 px
export default function GridWidgets() {
    return (
        <div className="grid h-full w-full grid-cols-4 grid-rows-6 gap-4">
            {/* Fila 1 */}
            <Container variant="transparent" colSpan={3} bodyClassName="justify-center">
                <ClockWidget />
            </Container>
            <Container title="Clima" colSpan={1}>
                <WeatherWidget />
            </Container>

            {/* Fila 2: sin título, la portada ocupa todo el alto */}
            <Container colSpan={4} bodyClassName="flex-row gap-5">
                <MediaWidget />
            </Container>

            {/* Fila 3 */}
            <Container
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
                <CalendarWidget />
            </Container>
            <Container title="Sistema" subtitle="hace 2 s" icon={<Cpu />} colSpan={2}>
                <SystemWidget />
            </Container>

            {/* Fila 4 */}
            <Container
                title="Jugar"
                icon={<Gamepad2 />}
                colSpan={4}
                action={<Button variant="ghost" size="sm">Ver biblioteca</Button>}
            >
                <SteamWidget />
            </Container>

            {/* Fila 5 */}
            <Container title="Accesos rápidos" colSpan={2}>
                <QuickTogglesWidget />
            </Container>
            <Container title="Enfoque" subtitle="Sesión 2 de 4" icon={<Timer />} colSpan={2}>
                <FocusTimerWidget />
            </Container>

            {/* Fila 6 */}
            <Container
                title="Notificaciones"
                colSpan={4}
                action={<Button variant="ghost" size="sm">Limpiar todo</Button>}
            >
                <NotificationHistory />
            </Container>
        </div>
    )
}
