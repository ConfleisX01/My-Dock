import type { ReactNode } from "react";

export function SectionHeader({ title, description, action }: {
    title: string;
    description?: string;
    action?: ReactNode;
}) {
    return (
        <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
                <h3 className="text-sm font-semibold">{title}</h3>
                {description && <p className="text-xs text-white/50">{description}</p>}
            </div>
            {action}
        </div>
    );
}
