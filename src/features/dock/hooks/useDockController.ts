import { useDockStore } from "../store/dock.store";
import { useMascotMood } from "./useMascotMood";

/** Adapta el estado de la aplicación y sus acciones a la interfaz del dock. */
export function useDockController() {
    const expanded = useDockStore((state) => state.expanded);
    const panelOpen = useDockStore((state) => state.panelOpen);
    const notifications = useDockStore((state) => state.notifications);
    const track = useDockStore((state) => state.track);
    const isPlaying = useDockStore((state) => state.isPlaying);
    const peeking = useDockStore((state) => state.peeking);

    const expand = useDockStore((state) => state.expand);
    const collapse = useDockStore((state) => state.collapse);
    const togglePanel = useDockStore((state) => state.togglePanel);
    const setHovering = useDockStore((state) => state.setHovering);
    const dismissNotification = useDockStore((state) => state.dismissNotification);
    const clearNotifications = useDockStore((state) => state.clearNotifications);
    const { mood } = useMascotMood({ notifications, isPlaying });

    return {
        state: { expanded, panelOpen, notifications, track, isPlaying, peeking, mood },
        actions: {
            expand,
            collapse,
            togglePanel,
            setHovering,
            dismissNotification,
            clearNotifications,
            playPrevious: () => window.dockApi?.mediaCommand("previous"),
            togglePlayback: () => window.dockApi?.mediaCommand("toggle"),
            playNext: () => window.dockApi?.mediaCommand("next"),
            openNotification: (id: string) => console.log("abrir", id),
        },
    };
}
