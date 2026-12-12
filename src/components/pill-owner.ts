import { createContext, useContext } from "react";

// Id de la píldora en la que está el contenido (lo provee PillContainer)
export const PillIdContext = createContext<string | null>(null);

/**
 * Para contenido que se renderiza en un portal fuera de la píldora (popovers, menús):
 * marcarlo como suyo hace que pasar el puntero o escribir en él cuente como "usar la píldora",
 * así no se contrae mientras lo usas.
 *   <Popover.Content {...usePillOwner()} />
 */
export function usePillOwner() {
    const id = useContext(PillIdContext);
    return id ? { "data-pill-owner": id } : {};
}
