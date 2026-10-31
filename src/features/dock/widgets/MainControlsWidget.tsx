import { Bell, HomeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MainControlsWidgetProps {
    hasUnread?: boolean;
    onHomeClick?: () => void;
    onNotificationsClick?: () => void;
}

export function MainControlsWidget({
    hasUnread = false,
    onHomeClick,
    onNotificationsClick,
}: MainControlsWidgetProps) {
    return (
        <>
            {/* TODO: Implementar funcion de onHome */}
            <Button hidden={true} type="button" size={"icon-sm"} onClick={onHomeClick} title="Inicio" variant={"ghost"}>
                <HomeIcon className="w-5 h-5" />
            </Button>
            <Button className={"relative"} type="button" size={"icon-sm"} onClick={onNotificationsClick} title="Notificaciones" variant={"ghost"}>
                <Bell className="w-5 h-5" />
                {hasUnread && (
                    <span className="absolute top-1 right-1 w-2 h-2 bg-indigo-600 rounded-full" />
                )}
            </Button>
        </>
    );
}