import { DockShell } from "./components/DockShell";
import { DockCollapsed } from "./components/DockCollapsed";
import { DockTopBar } from "./components/DockTopBar";
import { DockPanel } from "./components/DockPanel";
import { MainControlsWidget } from "./widgets/MainControlsWidget";
import { MediaPlayerWidget } from "./widgets/MediaPlayerWidget";
import { SystemControlsWidget } from "./widgets/SystemControlsWidget";
import { NotificationList } from "./notifications/NotificationList";
import type { DockNotification, MediaTrack } from "./types";
import type { MascotMood } from "./mascot/mascot";

export interface DockState {
    expanded: boolean;
    panelOpen: boolean;
    notifications: DockNotification[];
    track: MediaTrack | null;
    isPlaying: boolean;
    peeking: boolean;
    mood: MascotMood;
}

export interface DockActions {
    expand: () => void;
    collapse: () => void;
    togglePanel: () => void;
    setHovering: (hovering: boolean) => void;
    dismissNotification: (id: string) => void;
    openNotification: (id: string) => void;
    clearNotifications: () => void;
    playPrevious: () => void;
    togglePlayback: () => void;
    playNext: () => void;
}

export interface DockProps {
    state: DockState;
    actions: DockActions;
}

export default function Dock({ state, actions }: DockProps) {
    const { expanded, panelOpen, notifications, track, isPlaying, peeking, mood } = state;
    const showPeek = Boolean(peeking && track && !expanded);

    return (
        <div className="w-full h-full">
            <section className="w-full flex justify-center">
                <DockShell
                    peeking={showPeek}
                    onHoverChange={actions.setHovering}
                    expanded={expanded}
                    onExpand={actions.expand}
                    collapsedContent={<DockCollapsed isPeeking={peeking} mood={mood} track={track} />}
                >
                    <DockTopBar
                        left={
                            <MainControlsWidget
                                hasUnread={notifications.length > 0}
                                onNotificationsClick={actions.togglePanel}
                            />
                        }
                        center={
                            <MediaPlayerWidget
                                track={track}
                                isPlaying={isPlaying}
                                onPrevious={actions.playPrevious}
                                onPlayPause={actions.togglePlayback}
                                onNext={actions.playNext}
                            />
                        }
                        right={
                            <SystemControlsWidget
                                isPanelOpen={panelOpen}
                                onTogglePanel={actions.togglePanel}
                                onCollapse={actions.collapse}
                            />
                        }
                    />

                    <DockPanel open={panelOpen}>
                        <NotificationList
                            notifications={notifications}
                            onDismiss={actions.dismissNotification}
                            onOpen={actions.openNotification}
                            onClearNotifications={actions.clearNotifications}
                        />
                    </DockPanel>
                </DockShell>
            </section>
        </div>
    );
}
