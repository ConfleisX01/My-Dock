import { useEffect, useState } from "react";
import type { DeskLayout, DeskRect } from "@/types/desk";

/** Dónde va cada parte en la ventana del escritorio (null mientras no se sepa) */
export function useDeskLayout() {
    const [layout, setLayout] = useState<DeskLayout | null>(null);
    useEffect(() => window.dockApi?.desk?.onLayout(setLayout), []);
    return layout;
}

const NONE: DeskRect[] = [];

/** Las ventanas que se ven en su monitor, mientras hagan falta (con los widgets a la vista) */
export function useDeskWindows(on: boolean) {
    const [windows, setWindows] = useState<DeskRect[]>(NONE);
    useEffect(() => {
        if (!on) return;
        return window.dockApi?.desk?.onWindows(setWindows);
    }, [on]);
    return on ? windows : NONE;
}
