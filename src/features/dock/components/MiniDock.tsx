import type { ReactNode } from "react";

interface MiniDockProps {
    children: ReactNode;
}

export function MiniDock({ children }: MiniDockProps) {
    return (
        <aside
            data-interactive
            className="flex items-center gap-3 rounded-full bg-black p-2 text-white"
        >
            {children}
        </aside>
    );
}
