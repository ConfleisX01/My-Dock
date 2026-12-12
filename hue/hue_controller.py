"""
Controlador Philips Hue por Bluetooth (BLE).

Estructura:
  - Utilidades de color (RGB/HEX/Kelvin -> formato Hue).
  - HueController: toda la lógica del foco (pensado para importarlo
    más adelante desde otro software sin depender de la consola).
  - HueCLI: menú interactivo por consola para pruebas.

Escribe "help" al ejecutar para ver todos los comandos.
"""

from __future__ import annotations

import asyncio
import colorsys
import json
import math
import os
import random
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import HueBLE
from HueBLE import EffectType
from bleak import BleakScanner

# ---------------------------------------------------------------------------
# Configuración
# ---------------------------------------------------------------------------

# Dirección Bluetooth del foco (emparejado con Windows), p. ej. "AA:BB:CC:DD:EE:FF"
ADDRESS_ENV = "MY_DOCK_HUE_ADDRESS"
ADDRESS = os.environ.get(ADDRESS_ENV, "").strip()
SCAN_TIMEOUT = 15                 # segundos buscando el foco
MIN_INTERVAL = 0.15               # mínimo entre comandos BLE (no saturar el foco)
BRIGHTNESS_STEP = 10              # % que sube/baja con "+" y "-"
CUSTOM_SCENES_FILE = Path(__file__).with_name("custom_scenes.json")

# ---------------------------------------------------------------------------
# Utilidades de color
# ---------------------------------------------------------------------------

XY = tuple[float, float]


def rgb_to_xy(r: int, g: int, b: int) -> XY:
    """Convierte RGB (0-255) al espacio de color XY que usa Hue."""

    def gamma(c: float) -> float:
        c /= 255
        return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92

    r_, g_, b_ = gamma(r), gamma(g), gamma(b)
    x = r_ * 0.664511 + g_ * 0.154324 + b_ * 0.162028
    y = r_ * 0.283881 + g_ * 0.668433 + b_ * 0.047685
    z = r_ * 0.000088 + g_ * 0.072310 + b_ * 0.986039
    total = x + y + z
    if total == 0:
        return (0.3127, 0.3290)  # blanco neutro
    return (round(x / total, 4), round(y / total, 4))


def hue_to_xy(hue: float, saturation: float = 1.0) -> XY:
    """Tono (0-1) en el círculo cromático -> XY."""
    r, g, b = colorsys.hsv_to_rgb(hue % 1.0, saturation, 1.0)
    return rgb_to_xy(int(r * 255), int(g * 255), int(b * 255))


def kelvin_to_mired(kelvin: int) -> int:
    """Kelvin -> mireds, limitado al rango típico de Hue (2000K-6500K)."""
    return max(153, min(500, round(1_000_000 / kelvin)))


def mired_to_kelvin(mired: int) -> int:
    return round(1_000_000 / mired)


def pct_to_bri(pct: float) -> int:
    """Porcentaje (0-100) -> brillo Hue (1-254)."""
    return max(1, min(254, round(pct / 100 * 254)))


def bri_to_pct(bri: int) -> int:
    return round(bri / 254 * 100)


def clamp_bri(bri: float) -> int:
    return max(1, min(254, int(bri)))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


NAMED_COLORS: dict[str, tuple[int, int, int]] = {
    "rojo": (255, 0, 0),
    "naranja": (255, 110, 0),
    "ambar": (255, 160, 0),
    "amarillo": (255, 220, 0),
    "lima": (160, 255, 0),
    "verde": (0, 255, 0),
    "turquesa": (0, 255, 170),
    "cian": (0, 255, 255),
    "azul": (0, 0, 255),
    "indigo": (75, 0, 255),
    "morado": (140, 0, 255),
    "magenta": (255, 0, 255),
    "rosa": (255, 60, 160),
    "blanco": (255, 255, 255),
}


def parse_color(text: str) -> XY:
    """Acepta un nombre ('rojo'), HEX ('#ff0080') o RGB ('255,0,128')."""
    text = text.strip().lower()

    if text in NAMED_COLORS:
        return rgb_to_xy(*NAMED_COLORS[text])

    hex_text = text.lstrip("#")
    if len(hex_text) == 6 and all(c in "0123456789abcdef" for c in hex_text):
        return rgb_to_xy(*(int(hex_text[i:i + 2], 16) for i in (0, 2, 4)))

    parts = text.split(",")
    if len(parts) == 3:
        r, g, b = (int(p) for p in parts)
        if all(0 <= v <= 255 for v in (r, g, b)):
            return rgb_to_xy(r, g, b)

    raise ValueError(f"Color no reconocido: '{text}'")


# ---------------------------------------------------------------------------
# Escenas estáticas
# ---------------------------------------------------------------------------


@dataclass
class Scene:
    name: str
    brightness: int                 # 1-254
    xy: XY | None = None            # color...
    mired: int | None = None        # ...o temperatura de blanco

    def to_dict(self) -> dict:
        return {"name": self.name, "brightness": self.brightness,
                "xy": list(self.xy) if self.xy else None, "mired": self.mired}

    @classmethod
    def from_dict(cls, data: dict) -> Scene:
        xy = data.get("xy")
        return cls(name=data["name"], brightness=data["brightness"],
                   xy=tuple(xy) if xy else None, mired=data.get("mired"))


SCENES: dict[str, Scene] = {
    # --- Originales ---
    "gaming":    Scene("Cyberpunk", 100, xy=(0.25, 0.12)),
    "blood":     Scene("Blood Moon", 75, xy=(0.65, 0.32)),
    "cozy":      Scene("Dark Cozy", 110, xy=(0.43, 0.38)),
    "blue":      Scene("Night Blue", 90, xy=(0.16, 0.08)),
    # --- Colores ---
    "synthwave": Scene("Synthwave", 130, xy=(0.45, 0.20)),
    "matrix":    Scene("Matrix", 120, xy=(0.20, 0.70)),
    "toxic":     Scene("Tóxico", 150, xy=(0.38, 0.55)),
    "ocean":     Scene("Océano", 120, xy=(0.16, 0.25)),
    "forest":    Scene("Bosque", 90, xy=(0.25, 0.55)),
    "sunset":    Scene("Atardecer", 140, xy=(0.58, 0.38)),
    "lavender":  Scene("Lavanda", 120, xy=(0.30, 0.20)),
    "night":     Scene("Luz nocturna", 5, xy=(0.56, 0.40)),
    # --- Blancos funcionales ---
    "candlelight": Scene("Luz de vela", 60, mired=500),
    "relax":     Scene("Relajar", 140, mired=400),
    "read":      Scene("Lectura", 254, mired=233),
    "focus":     Scene("Concentración", 254, mired=182),
}

# Efectos que el propio foco ejecuta (no requieren que el PC siga enviando datos).
NATIVE_EFFECTS: dict[str, tuple[EffectType, str]] = {
    "candle":     (EffectType.CANDLE, "Vela"),
    "fireplace":  (EffectType.FIREPLACE, "Chimenea"),
    "prism":      (EffectType.PRISM, "Prisma (ciclo de colores)"),
    "sunrise":    (EffectType.SUNRISE, "Amanecer"),
    "sunset":     (EffectType.SUNSET, "Atardecer"),
    "sparkle":    (EffectType.SPARKLE, "Destellos"),
    "opal":       (EffectType.OPAL, "Ópalo"),
    "glisten":    (EffectType.GLISTEN, "Resplandor"),
    "underwater": (EffectType.UNDERWATER, "Bajo el agua"),
    "cosmos":     (EffectType.COSMOS, "Cosmos"),
    "sunbeam":    (EffectType.SUNBEAM, "Rayo de sol"),
    "enchant":    (EffectType.ENCHANT, "Encantado"),
}

# Animaciones por software: nombre -> (descripción, método de HueController)
ANIMATIONS: dict[str, tuple[str, str]] = {
    "rainbow":   ("Arcoíris continuo", "_anim_rainbow"),
    "breathe":   ("Respiración (color actual)", "_anim_breathe"),
    "party":     ("Fiesta: colores aleatorios", "_anim_party"),
    "police":    ("Sirena de policía", "_anim_police"),
    "storm":     ("Tormenta con relámpagos", "_anim_storm"),
    "heartbeat": ("Latido de corazón", "_anim_heartbeat"),
    "fire":      ("Fuego parpadeante", "_anim_fire"),
    "aurora":    ("Aurora boreal", "_anim_aurora"),
    "lava":      ("Lámpara de lava", "_anim_lava"),
    "strobe":    ("Estroboscopio (¡cuidado!)", "_anim_strobe"),
    "tour":      ("Recorre todas las escenas", "_anim_tour"),
}

# Curva de color/brillo para el despertador tipo amanecer: (posición 0-1, xy, brillo)
WAKE_FRAMES: list[tuple[float, XY, int]] = [
    (0.00, (0.67, 0.32), 1),      # rojo profundo, casi apagado
    (0.25, (0.60, 0.38), 40),     # rojo anaranjado
    (0.55, (0.53, 0.41), 120),    # naranja
    (0.80, (0.46, 0.41), 200),    # blanco cálido
    (1.00, (0.38, 0.38), 254),    # blanco luz de día
]


# ---------------------------------------------------------------------------
# Controlador
# ---------------------------------------------------------------------------


@dataclass
class LightState:
    power: bool | None = None
    bri: int | None = None
    xy: XY | None = None
    mired: int | None = None
    native_effect: bool = False


class HueController:
    """Control de alto nivel de un foco Hue por BLE."""

    def __init__(self, address: str) -> None:
        self.address = address
        self.light: HueBLE.HueBleLight | None = None
        self.state = LightState()
        self.custom_scenes: dict[str, Scene] = {}
        self._lock = asyncio.Lock()
        self._anim_task: asyncio.Task | None = None
        self._anim_name: str | None = None
        self._timer_task: asyncio.Task | None = None
        self._timer_end: float | None = None
        self._load_custom_scenes()

    # ----- Conexión -------------------------------------------------------

    async def connect(self) -> bool:
        print("Buscando Philips Hue...")
        device = await BleakScanner.find_device_by_address(self.address, timeout=SCAN_TIMEOUT)
        if device is None:
            print("No se encontró el foco. ¿Está encendido y cerca?")
            return False

        self.light = HueBLE.HueBleLight(device)
        print("Estableciendo conexión...")
        await self.light.connect()
        await self.refresh()
        print(f"Conectado: {self.light.name_in_app}")
        if not self.supports_effects:
            print("Aviso: este foco no soporta la API de efectos; "
                  "sin transiciones suaves ni efectos nativos.")
        return True

    async def disconnect(self) -> None:
        await self.stop_animation(reset_native=False)
        self.cancel_timer()
        if self.light and self.light.connected:
            await self.light.disconnect()

    async def _ensure_connected(self) -> None:
        if self.light is None:
            raise HueBLE.NotConnectedError("El foco no está inicializado.")
        if not self.light.connected:
            print("\n[Reconectando...]")
            await self.light.connect()

    @property
    def supports_effects(self) -> bool:
        return bool(self.light and self.light.supports_effects)

    async def refresh(self) -> None:
        """Lee el estado real del foco y actualiza el estado local."""
        await self._ensure_connected()
        await self.light.poll_state()
        lt = self.light
        self.state.power = lt.power_state
        self.state.bri = lt.brightness
        if lt.colour_temp_mode:
            self.state.mired, self.state.xy = lt.colour_temp, None
        else:
            self.state.xy, self.state.mired = lt.colour_xy, None

    # ----- Comando base ---------------------------------------------------

    async def apply(
        self,
        *,
        power: bool | None = True,
        bri: float | None = None,
        xy: XY | None = None,
        mired: int | None = None,
        effect: EffectType | None = None,
        effect_speed: int | None = None,
        transition_ms: int | None = 0,
    ) -> None:
        """
        Envía un cambio de estado al foco en un solo comando cuando es posible.
        Todo el resto de funciones pasa por aquí.
        """
        await self._ensure_connected()
        bri = clamp_bri(bri) if bri is not None else None
        xy = (float(xy[0]), float(xy[1])) if xy is not None else None

        # Si había un efecto nativo activo y ponemos un color, hay que quitarlo.
        if effect is None and self.state.native_effect and (xy or mired):
            effect = EffectType.NONE

        async with self._lock:
            if self.supports_effects:
                colour = xy if xy is not None else mired
                transition = None if transition_ms is None else max(0, transition_ms // 100)
                await self.light.set_effect(
                    power=power,
                    brightness=bri,
                    colour=colour,
                    effect=effect,
                    effect_speed=effect_speed,
                    transition=transition,
                )
            else:
                if power is not None and power != self.state.power:
                    await self.light.set_power(power)
                if bri is not None:
                    await self.light.set_brightness(bri)
                if xy is not None:
                    await self.light.set_colour_xy(*xy)
                elif mired is not None:
                    await self.light.set_colour_temp(mired)

        # Actualizar estado local
        if power is not None:
            self.state.power = power
        if bri is not None:
            self.state.bri = bri
        if xy is not None:
            self.state.xy, self.state.mired = xy, None
        elif mired is not None:
            self.state.mired, self.state.xy = mired, None
        if effect is not None:
            self.state.native_effect = effect != EffectType.NONE

    # ----- Acciones públicas ----------------------------------------------

    async def power(self, on: bool, fade_s: float = 0) -> None:
        await self.stop_animation()
        await self.apply(power=on, transition_ms=int(fade_s * 1000))

    async def toggle(self) -> None:
        await self.power(not self.state.power)

    async def set_brightness(self, pct: float, fade_s: float = 0.4) -> None:
        await self.stop_animation()
        await self.apply(bri=pct_to_bri(pct), transition_ms=int(fade_s * 1000))

    async def change_brightness(self, delta_pct: float) -> int:
        current = bri_to_pct(self.state.bri or 127)
        new_pct = max(1, min(100, current + delta_pct))
        await self.set_brightness(new_pct)
        return new_pct

    async def set_color(self, color: str | XY, bri_pct: float | None = None,
                        fade_s: float = 0.4) -> None:
        await self.stop_animation()
        xy = parse_color(color) if isinstance(color, str) else color
        bri = pct_to_bri(bri_pct) if bri_pct is not None else None
        await self.apply(xy=xy, bri=bri, transition_ms=int(fade_s * 1000))

    async def set_temperature(self, kelvin: int, bri_pct: float | None = None,
                              fade_s: float = 0.4) -> None:
        await self.stop_animation()
        bri = pct_to_bri(bri_pct) if bri_pct is not None else None
        await self.apply(mired=kelvin_to_mired(kelvin), bri=bri,
                         transition_ms=int(fade_s * 1000))

    async def random_color(self) -> XY:
        xy = hue_to_xy(random.random(), random.uniform(0.7, 1.0))
        await self.set_color(xy)
        return xy

    def get_scene(self, key: str) -> Scene | None:
        return self.custom_scenes.get(key) or SCENES.get(key)

    async def apply_scene(self, key: str, fade_s: float = 0.6) -> Scene:
        scene = self.get_scene(key)
        if scene is None:
            raise KeyError(key)
        await self.stop_animation()
        await self.apply(bri=scene.brightness, xy=scene.xy, mired=scene.mired,
                         transition_ms=int(fade_s * 1000))
        return scene

    async def start_native_effect(self, key: str, speed: int = 5) -> str:
        if not self.supports_effects:
            raise RuntimeError("Este foco no soporta efectos nativos.")
        effect, label = NATIVE_EFFECTS[key]
        await self.stop_animation(reset_native=False)
        effect_speed = round((max(1, min(10, speed)) - 1) / 9 * 254)
        await self.apply(effect=effect, effect_speed=effect_speed,
                         bri=self.state.bri or 200, transition_ms=None)
        return label

    async def start_animation(self, key: str, speed: int = 5) -> str:
        label, method = ANIMATIONS[key]
        speed = max(1, min(10, speed))
        await self.stop_animation()
        self._start_task(key, getattr(self, method)(speed))
        return label

    async def wake_up(self, minutes: float) -> None:
        """Simula un amanecer: de rojo tenue a blanco brillante."""
        await self.stop_animation()
        self._start_task(f"amanecer ({minutes:g} min)",
                         self._run_gradual(WAKE_FRAMES, minutes * 60))

    async def sleep_fade(self, minutes: float) -> None:
        """Baja la luz poco a poco hasta un ámbar tenue y apaga."""
        await self.stop_animation()
        start_xy = self.state.xy or (0.50, 0.41)
        start_bri = self.state.bri or 150
        frames = [(0.0, start_xy, start_bri), (1.0, (0.56, 0.40), 1)]
        self._start_task(f"dormir ({minutes:g} min)",
                         self._run_gradual(frames, minutes * 60, then_off=True))

    async def stop_animation(self, reset_native: bool = True) -> None:
        """Detiene la animación por software y, opcionalmente, el efecto nativo."""
        if self._anim_task and not self._anim_task.done():
            self._anim_task.cancel()
            try:
                await self._anim_task
            except asyncio.CancelledError:
                pass
        self._anim_task = None
        self._anim_name = None
        if reset_native and self.state.native_effect:
            await self.apply(power=None, effect=EffectType.NONE, transition_ms=None)

    def set_timer(self, minutes: float) -> None:
        """Apaga el foco (con fundido) dentro de N minutos."""
        self.cancel_timer()
        self._timer_end = time.monotonic() + minutes * 60

        async def _timer() -> None:
            await asyncio.sleep(minutes * 60)
            self._timer_end = None
            print("\n[Temporizador: apagando el foco]")
            await self.power(False, fade_s=3)

        self._timer_task = asyncio.create_task(_timer())

    def cancel_timer(self) -> bool:
        if self._timer_task and not self._timer_task.done():
            self._timer_task.cancel()
            self._timer_end = None
            return True
        return False

    @property
    def animation_name(self) -> str | None:
        return self._anim_name

    @property
    def timer_remaining_s(self) -> float | None:
        if self._timer_end is None:
            return None
        return max(0.0, self._timer_end - time.monotonic())

    # ----- Escenas personalizadas -----------------------------------------

    def save_current_as_scene(self, key: str, name: str | None = None) -> Scene:
        if self.state.xy is None and self.state.mired is None:
            raise RuntimeError("No hay un color conocido; usa 'status' primero.")
        scene = Scene(name or key, self.state.bri or 254,
                      xy=self.state.xy, mired=self.state.mired)
        self.custom_scenes[key] = scene
        self._save_custom_scenes()
        return scene

    def delete_custom_scene(self, key: str) -> bool:
        if self.custom_scenes.pop(key, None) is None:
            return False
        self._save_custom_scenes()
        return True

    def _load_custom_scenes(self) -> None:
        if CUSTOM_SCENES_FILE.exists():
            try:
                data = json.loads(CUSTOM_SCENES_FILE.read_text(encoding="utf-8"))
                self.custom_scenes = {k: Scene.from_dict(v) for k, v in data.items()}
            except (json.JSONDecodeError, KeyError, TypeError) as error:
                print(f"No se pudieron leer las escenas guardadas: {error}")

    def _save_custom_scenes(self) -> None:
        data = {k: s.to_dict() for k, s in self.custom_scenes.items()}
        CUSTOM_SCENES_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False),
                                      encoding="utf-8")

    # ----- Motor de animaciones -------------------------------------------

    def _start_task(self, name: str, coro) -> None:
        self._anim_name = name
        self._anim_task = asyncio.create_task(self._run_task(coro))

    async def _run_task(self, coro) -> None:
        try:
            await coro
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001
            print(f"\n[Animación detenida por error: {error}]")
        finally:
            self._anim_name = None

    @staticmethod
    def _interval(base_s: float, speed: int) -> float:
        """Velocidad 1 (lento) a 10 (rápido); 5 = base."""
        return max(MIN_INTERVAL, base_s * 5 / speed)

    async def _step(self, interval: float, smooth: bool = True, **kwargs) -> None:
        """Aplica un fotograma y espera; con 'smooth' el foco interpola el cambio."""
        await self.apply(transition_ms=int(interval * 1000) if smooth else 0, **kwargs)
        await asyncio.sleep(interval)

    async def _run_gradual(self, frames: list[tuple[float, XY, int]],
                           duration_s: float, then_off: bool = False) -> None:
        """Interpola una curva de fotogramas durante 'duration_s' segundos."""
        step_s = max(0.5, min(10.0, duration_s / 200))
        steps = max(1, math.ceil(duration_s / step_s))
        _, xy0, bri0 = frames[0]
        await self.apply(xy=xy0, bri=bri0, transition_ms=0)

        for i in range(1, steps + 1):
            t = i / steps
            for (p0, a_xy, a_bri), (p1, b_xy, b_bri) in zip(frames, frames[1:]):
                if t <= p1:
                    k = (t - p0) / (p1 - p0) if p1 > p0 else 1.0
                    xy = (lerp(a_xy[0], b_xy[0], k), lerp(a_xy[1], b_xy[1], k))
                    bri = lerp(a_bri, b_bri, k)
                    break
            else:
                _, xy, bri = frames[-1]
            await self._step(step_s, xy=xy, bri=bri)

        if then_off:
            await self.apply(power=False, transition_ms=1000)

    # ----- Animaciones ------------------------------------------------------

    async def _anim_rainbow(self, speed: int) -> None:
        hue = random.random()
        interval = self._interval(0.8, speed)
        while True:
            hue = (hue + 0.03) % 1.0
            await self._step(interval, xy=hue_to_xy(hue), bri=self.state.bri or 200)

    async def _anim_breathe(self, speed: int) -> None:
        xy = self.state.xy or (0.45, 0.40)
        peak = self.state.bri if (self.state.bri or 0) > 60 else 254
        period = 6.0 * 5 / speed
        interval = self._interval(0.4, speed)
        start = time.monotonic()
        while True:
            phase = ((time.monotonic() - start) % period) / period
            level = (1 - math.cos(phase * 2 * math.pi)) / 2   # 0 -> 1 -> 0
            await self._step(interval, xy=xy, bri=lerp(10, peak, level))

    async def _anim_party(self, speed: int) -> None:
        interval = self._interval(0.5, speed)
        while True:
            await self._step(interval, smooth=False,
                             xy=hue_to_xy(random.random()),
                             bri=random.randint(150, 254))

    async def _anim_police(self, speed: int) -> None:
        red, blue = rgb_to_xy(255, 0, 0), rgb_to_xy(0, 0, 255)
        flash = self._interval(0.18, speed)
        while True:
            for colour in (red, blue):
                for _ in range(2):
                    await self._step(flash, smooth=False, xy=colour, bri=254)
                    await self._step(flash, smooth=False, bri=5)

    async def _anim_storm(self, speed: int) -> None:
        base_xy, base_bri = (0.17, 0.12), 25
        white = (0.31, 0.33)
        await self.apply(xy=base_xy, bri=base_bri, transition_ms=1000)
        while True:
            await asyncio.sleep(random.uniform(1.5, 8.0) * 5 / speed)
            for _ in range(random.randint(1, 3)):          # relámpago (1-3 destellos)
                await self.apply(xy=white, bri=254, transition_ms=0)
                await asyncio.sleep(random.uniform(0.06, 0.15))
                await self.apply(xy=base_xy, bri=random.randint(5, 40), transition_ms=0)
                await asyncio.sleep(random.uniform(0.08, 0.3))
            await self.apply(xy=base_xy, bri=base_bri, transition_ms=800)

    async def _anim_heartbeat(self, speed: int) -> None:
        red = rgb_to_xy(255, 0, 20)
        rest = self._interval(1.0, speed)
        await self.apply(xy=red, bri=30, transition_ms=0)
        while True:
            for _ in range(2):  # "pum-pum"
                await self._step(MIN_INTERVAL, smooth=False, bri=254)
                await self._step(0.2, bri=60)
            await self._step(rest, bri=20)

    async def _anim_fire(self, speed: int) -> None:
        while True:
            xy = (random.uniform(0.55, 0.62), random.uniform(0.37, 0.40))
            interval = self._interval(random.uniform(0.15, 0.45), speed)
            await self._step(interval, xy=xy, bri=random.randint(70, 210))

    async def _anim_aurora(self, speed: int) -> None:
        palette = [(0.17, 0.60), (0.20, 0.45), (0.16, 0.25), (0.22, 0.15), (0.30, 0.18)]
        interval = self._interval(3.0, speed)
        while True:
            await self._step(interval, xy=random.choice(palette),
                             bri=random.randint(80, 200))

    async def _anim_lava(self, speed: int) -> None:
        palette = [(0.65, 0.32), (0.60, 0.38), (0.55, 0.40), (0.50, 0.25), (0.45, 0.20)]
        interval = self._interval(4.0, speed)
        while True:
            await self._step(interval, xy=random.choice(palette),
                             bri=random.randint(90, 220))

    async def _anim_strobe(self, speed: int) -> None:
        interval = self._interval(0.25, speed)
        await self.apply(xy=(0.3127, 0.3290), bri=254, transition_ms=0)
        while True:
            await self._step(interval, smooth=False, bri=254)
            await self._step(interval, smooth=False, bri=1)

    async def _anim_tour(self, speed: int) -> None:
        hold = 8.0 * 5 / speed
        while True:
            for scene in list(SCENES.values()) + list(self.custom_scenes.values()):
                await self.apply(bri=scene.brightness, xy=scene.xy, mired=scene.mired,
                                 transition_ms=1500)
                await asyncio.sleep(hold)


# ---------------------------------------------------------------------------
# Interfaz de consola
# ---------------------------------------------------------------------------


async def ainput(prompt: str) -> str:
    """input() sin bloquear el bucle asyncio (y que no cuelgue al cerrar)."""
    loop = asyncio.get_running_loop()
    future: asyncio.Future[str] = loop.create_future()

    def worker() -> None:
        try:
            line = input(prompt)
        except (EOFError, KeyboardInterrupt):
            line = "exit"
        loop.call_soon_threadsafe(lambda: future.done() or future.set_result(line))

    threading.Thread(target=worker, daemon=True).start()
    return await future


HELP_TEXT = """
Comandos
  <escena>                  Aplica una escena (ver 'scenes')
  on | off | toggle         Encender / apagar / alternar
  bri <0-100>  |  + | -     Brillo en % / subir o bajar {step}%
  color <nombre|#hex|r,g,b> [brillo%]   Ej: color rosa | color #ff0080 60
  temp <2000-6500> [brillo%]            Blanco en Kelvin. Ej: temp 2700
  random                    Color aleatorio
  fx <efecto> [vel 1-10]    Efecto nativo del foco (ver 'effects')
  anim <animación> [vel 1-10]           Animación por software (ver 'anims')
  stop                      Detiene animación / efecto
  wake <minutos>            Despertador: simula un amanecer
  sleep <minutos>           Baja la luz poco a poco y apaga
  fade <segundos>           Apagado con fundido
  timer <minutos> | timer cancel        Apagado programado
  save <nombre>  |  delete <nombre>     Guarda / borra escena personalizada
  status                    Estado actual del foco
  scenes | effects | anims  Listados
  help | exit
""".format(step=BRIGHTNESS_STEP)


class HueCLI:
    def __init__(self, hue: HueController) -> None:
        self.hue = hue

    async def run(self) -> None:
        print(HELP_TEXT)
        while True:
            line = (await ainput("\nhue> ")).strip().lower()
            if not line:
                continue
            if line in ("exit", "quit", "salir"):
                break
            try:
                await self.handle(line.split())
            except IndexError:
                print("Faltan argumentos para ese comando. Escribe 'help'.")
            except (ValueError, KeyError) as error:
                print(f"Entrada inválida: {error}. Escribe 'help'.")
            except RuntimeError as error:
                print(error)
            except HueBLE.HueBleError as error:
                print(f"Error de Bluetooth: {error}")

    async def handle(self, args: list[str]) -> None:
        hue = self.hue
        cmd, rest = args[0], args[1:]

        def num(i: int, default: float | None = None) -> float:
            if len(rest) > i:
                return float(rest[i])
            if default is None:
                raise ValueError(f"'{cmd}' necesita un número")
            return default

        if cmd == "help":
            print(HELP_TEXT)
        elif cmd in ("on", "off"):
            await hue.power(cmd == "on")
        elif cmd == "toggle":
            await hue.toggle()
        elif cmd in ("+", "-"):
            pct = await hue.change_brightness(BRIGHTNESS_STEP if cmd == "+" else -BRIGHTNESS_STEP)
            print(f"Brillo: {pct}%")
        elif cmd == "bri":
            await hue.set_brightness(num(0))
            print(f"Brillo: {num(0):g}%")
        elif cmd == "color":
            await hue.set_color(rest[0], num(1) if len(rest) > 1 else None)
            print(f"Color aplicado: {rest[0]}")
        elif cmd == "temp":
            await hue.set_temperature(int(num(0)), num(1) if len(rest) > 1 else None)
            print(f"Blanco a {int(num(0))}K")
        elif cmd == "random":
            xy = await hue.random_color()
            print(f"Color aleatorio: xy={xy}")
        elif cmd == "fx":
            if not rest or rest[0] not in NATIVE_EFFECTS:
                return self.print_effects()
            label = await hue.start_native_effect(rest[0], int(num(1, 5)))
            print(f"Efecto nativo: {label}")
        elif cmd == "anim":
            if not rest or rest[0] not in ANIMATIONS:
                return self.print_animations()
            label = await hue.start_animation(rest[0], int(num(1, 5)))
            print(f"Animación: {label}  (escribe 'stop' para detenerla)")
        elif cmd == "stop":
            await hue.stop_animation()
            print("Detenido.")
        elif cmd == "wake":
            await hue.wake_up(num(0, 15))
            print(f"Amanecer iniciado ({num(0, 15):g} min).")
        elif cmd == "sleep":
            await hue.sleep_fade(num(0, 15))
            print(f"Modo dormir iniciado ({num(0, 15):g} min).")
        elif cmd == "fade":
            await hue.power(False, fade_s=num(0, 5))
        elif cmd == "timer":
            if rest and rest[0] == "cancel":
                print("Temporizador cancelado." if hue.cancel_timer() else "No había temporizador.")
            else:
                hue.set_timer(num(0))
                print(f"El foco se apagará en {num(0):g} min.")
        elif cmd == "save":
            scene = hue.save_current_as_scene(rest[0], " ".join(rest[1:]) or None)
            print(f"Escena '{rest[0]}' guardada ({scene.name}).")
        elif cmd == "delete":
            print("Borrada." if hue.delete_custom_scene(rest[0]) else "No existe esa escena.")
        elif cmd == "status":
            await self.print_status()
        elif cmd == "scenes":
            self.print_scenes()
        elif cmd == "effects":
            self.print_effects()
        elif cmd == "anims":
            self.print_animations()
        elif hue.get_scene(cmd):
            scene = await hue.apply_scene(cmd)
            print(f"Escena aplicada: {scene.name}")
        else:
            print("Opción no reconocida. Escribe 'help'.")

    # ----- Listados ---------------------------------------------------------

    def print_scenes(self) -> None:
        print("\nEscenas:")
        for key, scene in SCENES.items():
            print(f"  {key:<12} {scene.name}")
        if self.hue.custom_scenes:
            print("Personalizadas:")
            for key, scene in self.hue.custom_scenes.items():
                print(f"  {key:<12} {scene.name}")

    @staticmethod
    def print_effects() -> None:
        print("\nEfectos nativos (fx <nombre> [velocidad 1-10]):")
        for key, (_, label) in NATIVE_EFFECTS.items():
            print(f"  {key:<12} {label}")

    @staticmethod
    def print_animations() -> None:
        print("\nAnimaciones (anim <nombre> [velocidad 1-10]):")
        for key, (label, _) in ANIMATIONS.items():
            print(f"  {key:<12} {label}")

    async def print_status(self) -> None:
        hue = self.hue
        await hue.refresh()
        lt, st = hue.light, hue.state
        print(f"\nFoco:        {lt.name_in_app} ({lt.model or 'modelo desconocido'})")
        print(f"Encendido:   {'sí' if st.power else 'no'}")
        if st.bri is not None:
            print(f"Brillo:      {bri_to_pct(st.bri)}%")
        if st.mired:
            print(f"Blanco:      {mired_to_kelvin(st.mired)}K")
        elif st.xy:
            print(f"Color (xy):  {st.xy[0]:.3f}, {st.xy[1]:.3f}")
        if hue.supports_effects:
            effect, speed = lt.effect or (None, None)
            if effect and effect != EffectType.NONE:
                name = getattr(effect, "name", str(effect)).lower()
                print(f"Efecto:      {name} (vel {speed})")
        if hue.animation_name:
            print(f"Animación:   {hue.animation_name}")
        remaining = hue.timer_remaining_s
        if remaining is not None:
            print(f"Temporizador: {remaining / 60:.1f} min restantes")


# ---------------------------------------------------------------------------
# Punto de entrada
# ---------------------------------------------------------------------------


async def main() -> None:
    if not ADDRESS:
        print(f"Falta la dirección del foco: define la variable de entorno {ADDRESS_ENV}.")
        return
    hue = HueController(ADDRESS)
    try:
        if not await hue.connect():
            return
        await HueCLI(hue).run()
    except HueBLE.HueBleError as error:
        print(f"Error: {error}")
    finally:
        await hue.disconnect()
        print("Conexión cerrada.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nInterrumpido.")
