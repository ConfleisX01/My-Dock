import { Check, Clock, House, Layers, MapPin, Package, ShoppingBag, TriangleAlert, Truck, Undo2, Wallet, type LucideIcon } from "lucide-react";
import type { TileIcon } from "@/lib/desktop-widgets";

/** Los iconos de los cuadros (los del artefacto son de lucide) */
export const TILE_ICONS: Record<TileIcon, LucideIcon> = {
    box: Package,
    truck: Truck,
    clock: Clock,
    pin: MapPin,
    house: House,
    bag: ShoppingBag,
    check: Check,
    alert: TriangleAlert,
    back: Undo2,
    layers: Layers,
    wallet: Wallet,
};

/** Abre esa página de Configuración en el dock (vive en su ventana) */
export const openInDock = (section: "packages" | "expenses") => window.dockApi?.taskbar?.openPanel(section);
