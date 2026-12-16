/**
 * El puntero entró en las zonas interactivas de esta ventana o salió de ellas. Lo avisa Rust
 * (click_through.rs): con el click-through puesto a la página puede no llegarle pointerleave, y
 * lo que se abre al pasar el puntero (la barra escondida, menús, vistas previas) se quedaría
 * abierto.
 */
const POINTER_OUT = "dock:pointer-out";
const POINTER_IN = "dock:pointer-in";

export function emitPointer(inside: boolean) {
    window.dispatchEvent(new Event(inside ? POINTER_IN : POINTER_OUT));
}

function on(event: string, callback: () => void) {
    window.addEventListener(event, callback);
    return () => window.removeEventListener(event, callback);
}

export const onPointerOut = (callback: () => void) => on(POINTER_OUT, callback);
export const onPointerIn = (callback: () => void) => on(POINTER_IN, callback);
