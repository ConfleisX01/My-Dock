/**
 * Evita que el dock quede oculto por "Mostrar escritorio" (Win+D) u otras acciones
 * que minimizan u ocultan las ventanas.
 *
 * Capas:
 *  1. Eventos: si la ventana se minimiza u oculta, se restaura al instante.
 *  2. Sondeo cada segundo como red de seguridad (por si algún evento no se emite).
 *  3. Se reafirma "siempre encima".
 *
 * Si algún día quieres ocultar el dock a propósito, pon `state.intentionallyHidden = true`.
 */
function keepVisible(win, { intervalMs = 1000 } = {}) {
    const state = { intentionallyHidden: false };

    const reassert = () => {
        if (!win || win.isDestroyed() || state.intentionallyHidden) return;

        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.showInactive(); // showInactive: no le quita el foco a tu app
        win.setAlwaysOnTop(true, "screen-saver");
    };

    // setImmediate: deja que Windows termine su acción antes de restaurar
    win.on("minimize", () => setImmediate(reassert));
    win.on("hide", () => setImmediate(reassert));

    const timer = setInterval(reassert, intervalMs);
    win.on("closed", () => clearInterval(timer));

    return state;
}

module.exports = { keepVisible };
