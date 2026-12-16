import { Component, type ErrorInfo, type ReactNode } from "react";

// Reintentos: 5 s, 10 s, 20 s... hasta 1 min. Si pasa un buen rato sin fallar, se vuelve a empezar
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;
const CALM_MS = 120_000;

/**
 * Aísla los fallos de cada isla: si una lanza un error al renderizar, solo desaparece esa
 * y el resto del dock sigue funcionando (sin esto, React desmonta toda la ventana transparente).
 * Pasados unos segundos se vuelve a intentar mostrar; si sigue fallando, se espera cada vez más.
 */
export class IslandBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
    state = { failed: false };
    private retry: ReturnType<typeof setTimeout> | undefined;
    private failures = 0;
    private lastFailure = 0;

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        const now = Date.now();
        if (now - this.lastFailure > CALM_MS) this.failures = 0;
        this.lastFailure = now;
        const wait = Math.min(RETRY_MS * 2 ** this.failures, RETRY_MAX_MS);
        this.failures++;
        console.error(`[dock] la isla "${this.props.name}" falló y se ocultó (reintento en ${wait / 1000} s):`, error, info.componentStack);
        // Reintento pasado un momento: el error pudo deberse a un dato pasajero
        clearTimeout(this.retry);
        this.retry = setTimeout(() => this.setState({ failed: false }), wait);
    }

    componentWillUnmount() {
        clearTimeout(this.retry);
    }

    render() {
        return this.state.failed ? null : this.props.children;
    }
}
