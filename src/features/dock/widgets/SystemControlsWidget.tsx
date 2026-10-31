import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { ChevronsUpDown, Settings, SpeakerIcon, X } from "lucide-react";

interface SystemControlsWidgetProps {
    isPanelOpen: boolean;
    onTogglePanel: () => void;
    onCollapse: () => void;
    onVolumeClick?: () => void;
    onSettingsClick?: () => void;
}

export function SystemControlsWidget({
    isPanelOpen,
    onTogglePanel,
    onCollapse,
    onVolumeClick,
    onSettingsClick,
}: SystemControlsWidgetProps) {
    return (
        <>
            <Button type="button" size={"icon-sm"} onClick={onTogglePanel} title="Inicio" variant={"ghost"}>
                <ChevronsUpDown className={cn("w-5 h-5 transition-transform duration-300", isPanelOpen && "rotate-180")} />
            </Button>
            <Button type="button" size={"icon-sm"} onClick={onCollapse} title="Ocultar dock" aria-label="Ocultar dock" variant={"ghost"}>
                <X className="w-5 h-5" />
            </Button>
            {/* TODO: Implementar funcion de onVolumenClick */}
            <Button hidden={true} type="button" size={"icon-sm"} onClick={onVolumeClick} title="Inicio" variant={"ghost"}>
                <SpeakerIcon className="w-5 h-5" />
            </Button>
            {/* TODO: Implementar funcion de onSettings */}
            <Button hidden={true} type="button" size={"icon-sm"} onClick={onSettingsClick} title="Inicio" variant={"ghost"}>
                <Settings className="w-5 h-5" />
            </Button>
        </>
    );
}
