import { useEffect } from "react";
import { SearchPanel } from "@/components/search/SearchPanel";
import { useAppsStore } from "@/stores/apps.store";
import { useClipboardStore } from "@/stores/clipboard.store";
import { usePaletteStore } from "@/stores/palette.store";
import type { DeskLayout } from "@/types/desk";
import { barThickness } from "@/widgets/taskbar/bar-size";
import { placeSearch } from "./search-place";

/**
 * El buscador en la ventana del escritorio: la tecla Windows, Win+S y el botón Buscar de la barra lo
 * abren aquí, encima de la barra de tareas del monitor principal (lib.rs, `palette_window`; con una
 * app en pantalla completa en él, sale en el dock). Lo que lleva el dock se lo pide a él
 */
export function DeskSearch({ layout }: { layout: DeskLayout }) {
    const isOpen = usePaletteStore((s) => s.isOpen);
    const { visible, autoHide, size, shape } = useAppsStore((s) => s.settings);

    useEffect(
        () =>
            window.dockApi?.onShortcut?.((action) => {
                if (action !== "palette") return;
                const palette = usePaletteStore.getState();
                if (palette.isOpen) palette.close();
                else palette.open();
            }),
        []
    );

    // El portapapeles lo lleva el dock (y solo se lo cuenta a él): al abrir, lo de ahora, para que
    // salga lo copiado hace poco
    useEffect(() => {
        if (!isOpen) return;
        let alive = true;
        void window.dockApi?.clipboard
            ?.list()
            .then((items) => alive && useClipboardStore.getState().setItems(items))
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, [isOpen]);

    // Se cierra con un clic fuera, como los menús de la barra (la ventana no siempre se entera)
    useEffect(() => {
        if (!isOpen) return;
        return window.dockApi?.topbar?.onOutside(() => usePaletteStore.getState().close());
    }, [isOpen]);

    const bar = visible && !autoHide ? barThickness(size, shape) : 0;
    const placement = placeSearch(layout, window.innerWidth, window.innerHeight, bar);
    return <SearchPanel placement={placement} remote />;
}
