import type { ReactNode } from "react";

interface DockTopBarProps {
    left: ReactNode;
    center: ReactNode;
    right: ReactNode;
}

export function DockTopBar({ left, center, right }: DockTopBarProps) {
    return (
        <div className="w-full grid grid-cols-[1fr_auto_1fr] items-center">
            <div className="flex items-center gap-2">{left}</div>
            <div className="flex justify-center px-4">{center}</div>
            <div className="flex items-center gap-2 justify-end">{right}</div>
        </div>
    );
}