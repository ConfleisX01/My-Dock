import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Aísla los fallos de cada isla: si una lanza un error al renderizar, solo desaparece esa
 * y el resto del dock sigue funcionando (sin esto, React desmonta toda la ventana transparente).
 * Pasados unos segundos se vuelve a intentar mostrar.
 */
export class IslandBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error(`[dock] la isla "${this.props.name}" falló y se ocultó:`, error, info.componentStack);
        // Reintento pasado un momento: el error pudo deberse a un dato pasajero
        setTimeout(() => this.setState({ failed: false }), 5000);
    }

    render() {
        return this.state.failed ? null : this.props.children;
    }
}
