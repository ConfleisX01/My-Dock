const { clipboard } = require("electron");
const crypto = require("crypto");

// Historial del portapapeles. Solo en memoria: nunca se escribe a disco y se pierde al cerrar
// el dock. El helper (módulo "clipboard") avisa de cada cambio y de si la app que copió pidió no
// guardarlo (gestores de contraseñas); el contenido se lee aquí, con el portapapeles de Electron.

const MAX_ITEMS = 30; // sin contar los fijados
const MAX_PINNED = 20;
const MAX_TEXT = 20_000; // caracteres: un texto enorme se recorta en el historial
const THUMB_WIDTH = 320;
const READ_DELAY_MS = 120; // algunas apps escriben el portapapeles en varios pasos

/**
 * Devuelve { list(), copy(id), paste(id), pin(id, pinned), remove(id), clear(), setEnabled(bool) }.
 * onChange(list) recibe la lista cada vez que cambia.
 */
function startClipboard(hub, onChange) {
    let items = []; // { id, kind: "text"|"image", text?, thumb?, width?, height?, image?, key, at, pinned }
    let enabled = false; // lo activa la UI (con la píldora desactivada no se guarda nada)
    let timer = null;

    // Lo que ve la UI (sin la imagen completa)
    const publicList = () =>
        items.map(({ id, kind, text, thumb, width, height, at, pinned }) => ({ id, kind, text, thumb, width, height, at, pinned }));
    const emit = () => onChange(publicList());

    function read() {
        const text = clipboard.readText().replace(/\r\n/g, "\n");
        if (text.trim()) {
            const clipped = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
            return { kind: "text", text: clipped, key: `t:${clipped}` };
        }
        const image = clipboard.readImage();
        if (image.isEmpty()) return null; // archivos, formatos propios de una app...
        const size = image.getSize();
        const thumb = size.width > THUMB_WIDTH ? image.resize({ width: THUMB_WIDTH, quality: "good" }) : image;
        // Huella de la miniatura: reconoce la misma imagen copiada dos veces sin comparar megas de píxeles
        const key = `i:${crypto.createHash("sha1").update(thumb.toBitmap()).digest("hex")}`;
        return { kind: "image", image, thumb: thumb.toDataURL(), width: size.width, height: size.height, key };
    }

    function capture() {
        timer = null;
        let entry;
        try {
            entry = read();
        } catch {
            return; // otra app tiene el portapapeles abierto: se pierde este, no pasa nada
        }
        if (!entry) return;

        // Ya estaba: sube arriba (conserva si estaba fijado)
        const existing = items.find((i) => i.key === entry.key);
        items = items.filter((i) => i !== existing);
        items.unshift({ ...entry, id: existing?.id ?? crypto.randomUUID(), at: Date.now(), pinned: existing?.pinned ?? false });

        // Recorta los no fijados más antiguos
        let unpinned = 0;
        items = items.filter((i) => i.pinned || ++unpinned <= MAX_ITEMS);
        emit();
    }

    hub.on("clipboard", (msg) => {
        if (msg.type !== "changed" || !enabled) return;
        if (msg.skip) return; // contraseñas y similares: ni se lee
        clearTimeout(timer);
        timer = setTimeout(capture, READ_DELAY_MS);
    });

    const find = (id) => items.find((i) => i.id === id);

    const writeBack = (item) => {
        if (item.kind === "text") clipboard.writeText(item.text);
        else clipboard.writeImage(item.image);
    };

    return {
        list: publicList,
        setEnabled(value) {
            enabled = Boolean(value);
            if (!enabled) {
                items = []; // desactivado: no queda nada guardado
                emit();
            }
        },
        copy(id) {
            const item = find(id);
            if (item) writeBack(item); // el aviso del cambio lo sube arriba
            return Boolean(item);
        },
        /** Lo copia y pulsa Ctrl+V en la app activa (tras `delayMs`, para que recupere el foco) */
        paste(id, delayMs = 0) {
            const item = find(id);
            if (!item) return false;
            writeBack(item);
            setTimeout(() => hub.send("clipboard", "paste"), Math.min(Math.max(delayMs, 0), 1000) + 60);
            return true;
        },
        pin(id, pinned) {
            const item = find(id);
            if (!item) return;
            if (pinned && items.filter((i) => i.pinned).length >= MAX_PINNED) return;
            item.pinned = Boolean(pinned);
            emit();
        },
        remove(id) {
            items = items.filter((i) => i.id !== id);
            emit();
        },
        /** Vacía el historial; los fijados se quedan */
        clear() {
            items = items.filter((i) => i.pinned);
            emit();
        },
    };
}

module.exports = { startClipboard };
