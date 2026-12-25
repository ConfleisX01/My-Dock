"""
Servicio de la luz Hue para My Dock.

Envuelve HueController (hue_controller.py, el controlador de consola sin cambios) y habla con
el dock por líneas JSON:

  stdout  ->  {"type": "status", "status": "searching|connected|unavailable", ...}
              {"type": "catalog", ...}   escenas, efectos y animaciones (una vez, y al cambiar)
              {"type": "state", ...}     estado del foco (solo cuando cambia)
              {"type": "error", "message": "..."}
  stdin   <-  {"cmd": "power", "on": true}, {"cmd": "brightness", "value": 40}, ...

Busca el foco y se reconecta solo: la píldora del dock se muestra mientras está conectado.
Al cerrarse stdin (el dock se cierra) se desconecta limpiamente y termina.

Uso: python -u hue_service.py [--address AA:BB:...] [--scenes ruta/escenas.json]
La dirección del foco sale de la variable de entorno MY_DOCK_HUE_ADDRESS si no se pasa --address.

Buscar focos cercanos (para elegir uno en Configuración) y terminar:
     python -u hue_service.py --scan [--timeout 10]
  -> {"type": "scan", "devices": [{"address": "AA:BB:...", "name": "Hue color lamp", "rssi": -60}]}
     {"type": "scan", "devices": [], "error": "..."}   si el Bluetooth falla
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import os
import re
import sys
import threading
import time
import unicodedata
from pathlib import Path

# El protocolo va por el stdout real; todo lo que imprima el controlador (print) va a stderr,
# que el dock solo registra en su consola
PROTOCOL = sys.stdout
sys.stdout = sys.stderr

try:
    import hue_controller as hc
    from bleak import BleakScanner
    from HueBLE import EffectType, HueBleError
    from HueBLE.const import UUID_HUE_IDENTIFIER
except ImportError as error:  # Python sin HueBLE/bleak: el dock no reintenta (código 3)
    PROTOCOL.write(json.dumps({
        "type": "status",
        "status": "unavailable",
        "message": f"Falta una dependencia de Python: {error.name or error}. Instala HueBLE (pip install HueBLE).",
    }) + "\n")
    PROTOCOL.flush()
    sys.exit(3)

RETRY_S = 12            # espera entre búsquedas cuando el foco no aparece
WATCH_S = 1.0           # cada cuánto se revisa la conexión y el estado
GRACE_S = 5.0           # un corte breve (HueBLE se reconecta solo) no oculta la píldora
CONNECT_TIMEOUT_S = 75  # búsqueda (15 s) + conexión con reintentos
EXIT_TIMEOUT_S = 4      # margen para desconectar al cerrar
EXIT_UNAVAILABLE = 3    # el dock no reintenta
SCAN_DEFAULT_S = 10     # búsqueda de focos para Configuración
MAC = re.compile(r"^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")
# Las claves de los colores van sin tilde; su nombre, con ella
COLOR_NAMES = {"ambar": "Ámbar", "indigo": "Índigo"}
# Cómo llama el controlador al amanecer y a dormir mientras corren: "amanecer (10 min)"
GRADUAL = re.compile(r"^(amanecer|dormir) \((\d+(?:\.\d+)?) min\)$")

log = logging.getLogger("hue-service")


# ---------------------------------------------------------------------------
# Colores para la UI (XY / mireds -> #rrggbb aproximado, a brillo máximo)
# ---------------------------------------------------------------------------


def _to_hex(r: float, g: float, b: float) -> str:
    r, g, b = (max(0.0, c) for c in (r, g, b))
    peak = max(r, g, b) or 1.0
    return "#" + "".join(f"{round(min(1.0, c / peak) * 255):02x}" for c in (r, g, b))


def xy_to_hex(xy) -> str:
    x, y = xy
    if y <= 0:
        return "#ffffff"
    z = 1.0 - x - y
    big_x, big_y, big_z = x / y, 1.0, z / y
    r = big_x * 1.656492 - big_y * 0.354851 - big_z * 0.255038
    g = -big_x * 0.707196 + big_y * 1.655397 + big_z * 0.036152
    b = big_x * 0.051713 - big_y * 0.121364 + big_z * 1.011530
    peak = max(r, g, b)
    if peak > 1:
        r, g, b = r / peak, g / peak, b / peak

    def gamma(c: float) -> float:
        c = max(0.0, c)
        return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055

    return _to_hex(gamma(r), gamma(g), gamma(b))


def kelvin_to_hex(kelvin: float) -> str:
    """Aproximación de Tanner Helland (suficiente para pintar una muestra)."""
    t = max(1000.0, min(40000.0, kelvin)) / 100
    if t <= 66:
        r = 255.0
        g = 99.4708025861 * math.log(t) - 161.1195681661
        b = 0.0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307
    else:
        r = 329.698727446 * (t - 60) ** -0.1332047592
        g = 288.1221695283 * (t - 60) ** -0.0755148492
        b = 255.0
    return _to_hex(*(max(0.0, min(255.0, c)) / 255 for c in (r, g, b)))


def scene_hex(scene: hc.Scene) -> str:
    if scene.xy:
        return xy_to_hex(scene.xy)
    return kelvin_to_hex(hc.mired_to_kelvin(scene.mired or 366))


def color_name(key: str) -> str:
    return COLOR_NAMES.get(key, key.capitalize())


def scene_key(name: str) -> str:
    """La clave de una escena propia: solo a-z, 0-9 y guiones (lo que deja pasar el dock, hue.rs
    › key), y como mucho 48. «Noche cálida» -> "custom-noche-calida"."""
    plain = "".join(ch for ch in unicodedata.normalize("NFKD", name.lower()) if not unicodedata.combining(ch))
    slug = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:41].strip("-")
    return "custom-" + (slug or "escena")


def gradual_of(animation: str | None) -> dict | None:
    """El amanecer o el dormir en marcha: {"kind": "wake" | "sleep", "minutes": 10}."""
    match = GRADUAL.match(animation or "")
    if not match:
        return None
    minutes = float(match[2])
    return {"kind": "wake" if match[1] == "amanecer" else "sleep",
            "minutes": int(minutes) if minutes.is_integer() else minutes}


# ---------------------------------------------------------------------------
# Servicio
# ---------------------------------------------------------------------------


class HueService:
    def __init__(self, address: str) -> None:
        self.hue = hc.HueController(address)
        self.loop = asyncio.get_running_loop()
        self.commands: asyncio.Queue[dict | None] = asyncio.Queue()
        self.status: str | None = None
        self.last_state: str | None = None
        self.last_catalog: str | None = None
        self.lost_since: float | None = None
        self.watched_light = None
        self.state_dirty = False
        self.closing = False
        self.last_scene: str | None = None  # la última escena aplicada o guardada

    # ----- Salida ----------------------------------------------------------

    def send(self, message: dict) -> None:
        try:
            PROTOCOL.write(json.dumps(message, ensure_ascii=False) + "\n")
            PROTOCOL.flush()
        except (OSError, ValueError):  # el dock cerró la tubería
            pass

    def set_status(self, status: str, message: str = "") -> None:
        if status == self.status:
            return
        self.status = status
        self.send({"type": "status", "status": status, "message": message})
        if status == "connected":
            self.last_state = None  # el dock necesita el estado completo al reaparecer
            self.last_catalog = None

    def emit_catalog(self) -> None:
        catalog = {
            "type": "catalog",
            "scenes": [
                {"key": k, "name": s.name, "color": scene_hex(s), "custom": False}
                for k, s in hc.SCENES.items()
            ] + [
                {"key": k, "name": s.name, "color": scene_hex(s), "custom": True}
                for k, s in self.hue.custom_scenes.items()
            ],
            "effects": [{"key": k, "name": label} for k, (_, label) in hc.NATIVE_EFFECTS.items()],
            "animations": [{"key": k, "name": label} for k, (label, _) in hc.ANIMATIONS.items()],
            "colors": [
                {"key": k, "name": color_name(k), "color": "#{:02x}{:02x}{:02x}".format(*rgb)}
                for k, rgb in hc.NAMED_COLORS.items()
            ],
        }
        text = json.dumps(catalog, ensure_ascii=False)
        if text != self.last_catalog:
            self.last_catalog = text
            self.send(catalog)

    def look(self) -> tuple[str | None, str | None]:
        """La escena y el color con nombre que tiene la luz, si los puso el dock. Se compara lo
        último que se le pidió al foco (él devuelve el color redondeado); tras reconectar, el
        controlador lo lee del foco y ya no coincide con ninguno."""
        hue, st = self.hue, self.hue.state
        if hue.animation_name or st.native_effect or (st.xy is None and st.mired is None):
            return None, None
        scenes = {**hc.SCENES, **hue.custom_scenes}
        # La última aplicada primero: dos escenas pueden tener el mismo color
        keys = sorted(scenes, key=lambda k: k != self.last_scene)
        scene = next((k for k in keys if scenes[k].xy == st.xy and scenes[k].mired == st.mired), None)
        named = None
        if st.xy is not None:
            named = next((k for k, rgb in hc.NAMED_COLORS.items() if hc.rgb_to_xy(*rgb) == st.xy), None)
        return scene, named

    def snapshot(self) -> dict:
        hue, light, st = self.hue, self.hue.light, self.hue.state
        # Lo que informa el propio foco (cambia también desde la app de Hue o el interruptor)
        power = light.power_state if light and light.power_state is not None else st.power
        bri = light.brightness if light and light.brightness is not None else st.bri
        if light and light.colour_temp_mode is not None:
            mired = light.colour_temp if light.colour_temp_mode else None
            xy = None if light.colour_temp_mode else light.colour_xy
        else:
            mired, xy = st.mired, st.xy

        effect_key = None
        if hue.supports_effects and light and light.effect:
            effect = light.effect[0]
            if effect is not None and effect != EffectType.NONE:
                effect_key = next((k for k, (e, _) in hc.NATIVE_EFFECTS.items() if e == effect), "other")

        remaining = hue.timer_remaining_s
        color = xy_to_hex(xy) if xy else kelvin_to_hex(hc.mired_to_kelvin(mired)) if mired else None
        scene, named = self.look()
        return {
            "type": "state",
            "address": hue.address,
            "name": (light.name_in_app or light.name) if light else None,
            "power": power,
            "brightness": hc.bri_to_pct(bri) if bri is not None else None,
            "mode": "temperature" if mired else "color" if xy else None,
            "kelvin": hc.mired_to_kelvin(mired) if mired else None,
            "xy": [round(xy[0], 4), round(xy[1], 4)] if xy else None,
            "color": color,
            "effect": effect_key,
            "animation": hue.animation_name,
            "timerEndsAt": round((time.time() + remaining) * 1000) if remaining is not None else None,
            "supportsEffects": hue.supports_effects,
            "scene": scene,           # clave de la escena puesta (del catálogo), o None
            "named": named,           # clave del color con nombre puesto, o None
            "gradual": gradual_of(hue.animation_name),
        }

    def emit_state(self, force: bool = False) -> None:
        self.state_dirty = False
        if self.status != "connected":
            return
        state = self.snapshot()
        text = json.dumps(state, ensure_ascii=False)
        if force or text != self.last_state:
            self.last_state = text
            self.send(state)

    def on_light_changed(self) -> None:
        """Callback de HueBLE (cambio de estado o corte). No debe lanzar excepciones."""
        try:
            if not self.state_dirty:
                self.state_dirty = True
                self.loop.call_soon_threadsafe(self.loop.call_later, 0.15, self.emit_state)
        except RuntimeError:
            pass

    # ----- Conexión --------------------------------------------------------

    async def drop_light(self) -> None:
        light = self.hue.light
        if light is None:
            return
        try:
            light.remove_callback(self.on_light_changed)
        except ValueError:
            pass
        try:
            await asyncio.wait_for(light.disconnect(), 5)
        except Exception:  # noqa: BLE001
            pass
        self.hue.light = None
        self.watched_light = None

    def reconnecting(self) -> bool:
        task = getattr(self.hue.light, "_reconnect_task", None)
        return bool(task and not task.done())

    async def supervise(self) -> None:
        while not self.closing:
            light = self.hue.light
            if light is not None and light.connected:
                self.lost_since = None
                if self.watched_light is not light:
                    light.add_callback_on_state_changed(self.on_light_changed)
                    self.watched_light = light
                self.set_status("connected")
                self.emit_catalog()
                self.emit_state()
                await asyncio.sleep(WATCH_S)
                continue

            # Corte: HueBLE intenta reconectar por su cuenta; se espera un poco antes de ocultar
            if light is not None:
                now = time.monotonic()
                self.lost_since = self.lost_since or now
                if self.reconnecting() or now - self.lost_since < GRACE_S:
                    await asyncio.sleep(WATCH_S)
                    continue
                if self.status == "connected":
                    self.set_status("searching", "Se perdió la conexión con el foco")
                if self.reconnecting():
                    await asyncio.sleep(WATCH_S)
                    continue
                await self.drop_light()

            self.set_status("searching", "Buscando el foco")
            ok = False
            try:
                ok = await asyncio.wait_for(self.hue.connect(), CONNECT_TIMEOUT_S)
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001 (BleakError, HueBleError, TimeoutError…)
                log.warning("No se pudo conectar: %s", error)
            if ok and self.hue.light is not None and self.hue.light.connected:
                self.lost_since = None
                continue
            await self.drop_light()
            await asyncio.sleep(RETRY_S)

    # ----- Comandos ----------------------------------------------------------

    # Comandos de "valor continuo": si llegan varios seguidos solo cuenta el último
    COALESCE = {"brightness", "color", "temperature"}

    async def worker(self) -> None:
        while True:
            batch = [await self.commands.get()]
            while not self.commands.empty():
                batch.append(self.commands.get_nowait())
            for i, command in enumerate(batch):
                if command is None:
                    return
                kind = command.get("cmd")
                later = batch[i + 1:]
                if kind in self.COALESCE and any(c and c.get("cmd") == kind for c in later):
                    continue
                await self.run(command)

    async def run(self, command: dict) -> None:
        kind = command.get("cmd")
        if kind == "refresh":
            self.emit_catalog()
            self.emit_state(force=True)
            return
        if self.status != "connected" or not (self.hue.light and self.hue.light.connected):
            self.send({"type": "error", "message": "La luz no está conectada"})
            return
        try:
            await self.execute(kind, command)
        except (ValueError, KeyError, TypeError) as error:
            self.send({"type": "error", "message": f"Comando no válido: {error}"})
        except (RuntimeError, HueBleError) as error:
            self.send({"type": "error", "message": str(error) or "Error de Bluetooth"})
        except Exception as error:  # noqa: BLE001 (BleakError, TimeoutError…)
            log.warning("Error al ejecutar %s: %s", kind, error)
            self.send({"type": "error", "message": "No se pudo enviar a la luz"})
        self.emit_catalog()
        self.emit_state()

    async def execute(self, kind: str, c: dict) -> None:
        hue = self.hue

        def number(key: str, lo: float, hi: float, default: float | None = None) -> float:
            value = c.get(key, default)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"'{key}' debe ser un número")
            return max(lo, min(hi, float(value)))

        def key_in(table: dict) -> str:
            key = c.get("key")
            if not isinstance(key, str) or key not in table:
                raise KeyError(key)
            return key

        if kind == "power":
            await hue.power(bool(c.get("on")), fade_s=number("fade", 0, 60, 0))
        elif kind == "toggle":
            await hue.toggle()
        elif kind == "brightness":  # apply() enciende el foco si estaba apagado
            await hue.set_brightness(number("value", 1, 100))
        elif kind == "color":
            await hue.set_color(str(c.get("color", "")))
        elif kind == "temperature":
            await hue.set_temperature(int(number("kelvin", 2000, 6500)))
        elif kind == "random":
            await hue.random_color()
        elif kind == "scene":
            key = c.get("key")
            if not isinstance(key, str) or hue.get_scene(key) is None:
                raise KeyError(key)
            await hue.apply_scene(key)
            self.last_scene = key
        elif kind == "effect":
            await hue.start_native_effect(key_in(hc.NATIVE_EFFECTS), int(number("speed", 1, 10, 5)))
        elif kind == "animation":
            await hue.start_animation(key_in(hc.ANIMATIONS), int(number("speed", 1, 10, 5)))
        elif kind == "stop":
            await hue.stop_animation()
        elif kind == "wake":
            await hue.wake_up(number("minutes", 1, 120, 15))
        elif kind == "sleep":
            await hue.sleep_fade(number("minutes", 1, 120, 15))
        elif kind == "timer":
            hue.set_timer(number("minutes", 1, 24 * 60))
        elif kind == "timer_cancel":
            hue.cancel_timer()
        elif kind == "save_scene":
            name = str(c.get("name", "")).strip()[:40]
            if not name:
                raise ValueError("la escena necesita un nombre")
            key = scene_key(name)
            hue.save_current_as_scene(key, name)
            self.last_scene = key
        elif kind == "delete_scene":
            key = c.get("key")
            if not isinstance(key, str) or not hue.delete_custom_scene(key):
                raise KeyError(key)
        else:
            raise ValueError(f"desconocido: {kind}")

    # ----- Entrada -------------------------------------------------------------

    def read_stdin(self) -> None:
        """Hilo: líneas JSON de stdin -> cola de comandos. EOF = el dock se cerró."""
        for raw in sys.stdin.buffer:
            try:
                command = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
            if isinstance(command, dict):
                self.loop.call_soon_threadsafe(self.commands.put_nowait, command)
        self.loop.call_soon_threadsafe(self.commands.put_nowait, None)

    async def close(self) -> None:
        self.closing = True
        try:
            await asyncio.wait_for(self.hue.disconnect(), EXIT_TIMEOUT_S)
        except Exception:  # noqa: BLE001
            pass


def exit_watchdog() -> None:
    """Si desconectar se cuelga (Bluetooth del sistema bloqueado), se sale igualmente."""
    time.sleep(EXIT_TIMEOUT_S + 2)
    os._exit(0)


async def scan(timeout: float) -> None:
    """Focos Hue que se anuncian cerca (uno ya conectado a otro equipo o app no se anuncia)."""
    found: dict[str, dict] = {}

    def seen(device, adv) -> None:
        if UUID_HUE_IDENTIFIER not in (adv.service_uuids or []):
            return
        address = device.address.upper()
        name = adv.local_name or device.name or found.get(address, {}).get("name")
        found[address] = {"address": address, "name": name, "rssi": adv.rssi}

    result: dict = {"type": "scan", "devices": []}
    try:
        async with BleakScanner(seen):
            await asyncio.sleep(timeout)
    except Exception as error:  # noqa: BLE001 (Bluetooth apagado o sin adaptador)
        log.warning("No se pudo buscar: %s", error)
        result["error"] = "No se pudo buscar: ¿está el Bluetooth activado?"
    result["devices"] = sorted(found.values(), key=lambda d: -(d["rssi"] if d["rssi"] is not None else -999))
    PROTOCOL.write(json.dumps(result, ensure_ascii=False) + "\n")
    PROTOCOL.flush()


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--address", default=hc.ADDRESS)
    parser.add_argument("--scenes", help="archivo de escenas personalizadas (JSON)")
    parser.add_argument("--scan", action="store_true", help="buscar focos cercanos y terminar")
    parser.add_argument("--timeout", type=float, default=SCAN_DEFAULT_S)
    args = parser.parse_args()
    if args.scan:
        await scan(max(1.0, min(30.0, args.timeout)))
        return
    if not MAC.match(args.address or ""):
        problem = "La dirección del foco no es válida" if args.address else "No hay ningún foco elegido"
        PROTOCOL.write(json.dumps({
            "type": "status",
            "status": "unavailable",
            "message": f"{problem}: búscalo en Configuración › Foco Hue (o define {hc.ADDRESS_ENV}).",
        }) + "\n")
        PROTOCOL.flush()
        sys.exit(EXIT_UNAVAILABLE)
    args.address = args.address.upper()
    if args.scenes:
        hc.CUSTOM_SCENES_FILE = Path(args.scenes)

    service = HueService(args.address)
    threading.Thread(target=service.read_stdin, daemon=True).start()
    supervisor = asyncio.create_task(service.supervise())
    try:
        await service.worker()  # termina al cerrarse stdin
    finally:
        threading.Thread(target=exit_watchdog, daemon=True).start()
        supervisor.cancel()
        try:
            await supervisor
        except (asyncio.CancelledError, Exception):  # noqa: BLE001
            pass
        await service.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr, format="%(name)s: %(message)s")
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
