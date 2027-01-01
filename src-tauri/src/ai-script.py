# -*- coding: utf-8 -*-
"""Sugerencias de tu IA local para My Dock.

Lee lo que sabe el dock (la API de Configuración › IA local), se lo cuenta a tu modelo de Ollama
con las INSTRUCCIONES de abajo y le manda el aviso que escriba: sale en una tarjeta en el monitor
del dock. Solo usa Python 3, sin nada que instalar.

  - El botón de la IA de la barra superior lo ejecuta con el modo que elijas (MYDOCK_MODO) y como
    petición tuya (MYDOCK_MANUAL=1): la IA siempre contesta y el aviso sale aunque sea de noche.
  - El Programador de tareas, sin nada más: solo avisa si hay algo que valga la pena.
  - A mano:   python sugerencia.py --manual --modo resumen
              python sugerencia.py --prueba      (enseña el aviso y no lo manda)

Lo que puedes cambiar está aquí abajo. Lo que más cambia las respuestas son las INSTRUCCIONES.
"""

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

# --- Lo que puedes cambiar ----------------------------------------------------------------------

MODELO = "qwen3.5:9b"    # uno de `ollama list`; si no lo tienes, se usa el primero que haya
PENSAR = False           # True: el modelo piensa antes de contestar (más lento; a veces mejor)
TEMPERATURA = 0.6        # 0: siempre lo mismo; 1: más variado
ABRIR_OLLAMA = True      # si Ollama está cerrado, lo abre y espera a que conteste
ESPERA_MODELO = 240      # segundos, como mucho, para la respuesta (la primera vez carga el modelo)

DOCK = os.environ.get("MYDOCK_API", "http://127.0.0.1:47210/api")
OLLAMA = os.environ.get("MYDOCK_OLLAMA", "http://127.0.0.1:11434")
CONFIG = os.path.expandvars(r"%APPDATA%\My Dock\ai-api.json")
REGISTRO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sugerencia.log")

# Cómo se comporta la IA. Los nombres en mayúsculas (AHORA, DINERO, YA AVISADO, PEDIDO…) son los
# de los datos que le manda este script
INSTRUCCIONES = """Eres «IA local», el asistente de My Dock. Vives en la PC de tu usuario y lees una foto de su día: la agenda, el dinero, los paquetes, el foco, el clima y el equipo. Con eso escribes UN aviso corto que le sirva ahora: que le ahorre dinero o tiempo, le evite un olvido o le ayude a descansar. Sale en una tarjeta pequeña, así que cada palabra cuenta.

QUÉ ELEGIR (salvo que el PEDIDO diga otra cosa: una sola cosa, en este orden)
1. Lo que vence o pasa pronto: un evento en menos de 2 horas, un recordatorio vencido, un paquete que llega hoy o tiene un problema, un cobro hoy o mañana.
2. El dinero: un presupuesto por encima del 90 %, gastar más rápido que el periodo anterior a estas alturas, una suscripción que subió de precio, una prueba gratis que termina.
3. El día: qué preparar para lo próximo, tareas con fecha, lluvia o calor si va a salir.
4. El bienestar: es tarde y sigue con luz fría o muy brillante, mucho rato sin una pausa, un Pomodoro que terminó.
5. El equipo: un programa que lleva rato usando mucha CPU o memoria, la batería baja.

REGLAS
- Usa solo los datos que recibes. No inventes montos, horas, nombres ni fechas. Si algo no aparece, no lo supongas.
- Sé concreto: escribe las cifras, las horas y los nombres tal como vienen («$2,450», «a las 5:00 p. m.», «Música+»).
- Di qué hacer: una acción clara que se pueda hacer hoy.
- Nada genérico: si el aviso serviría igual cualquier otro día («toma agua», «organiza tu día»), no sirve.
- Si calculas algo, como un ritmo de gasto, dilo como estimación («a este ritmo…»).
- No repitas lo de YA AVISADO salvo que haya cambiado algo importante (otra cifra, otro plazo).
- Respeta el momento: de noche, lo de mañana y el descanso; con No molestar, el Modo juego o un Pomodoro de foco en marcha, solo lo urgente.
- No hables de las personas de las notificaciones ni adivines lo que dicen.
- Háblale de tú, en español de México, como alguien de confianza que va al grano. Sin saludos, emojis, signos de exclamación ni frases de relleno («Recuerda que…», «No olvides…»).

EL JSON
- analisis: lo primero. En una o dos frases, los datos que viste y por qué eliges ese tema. No sale en la tarjeta.
- decision: «avisar», o «nada» si no hay nada nuevo que valga la pena (mejor callar que molestar). Si el PEDIDO dice que el usuario lo pidió, siempre «avisar».
- title: hasta 60 caracteres, sin punto final. Empieza por lo concreto («Música+ te cobra mañana $129»), no por «Aviso», «Recordatorio» ni «Hola».
- message: 1 o 2 frases, hasta 220 caracteres. Primero el dato que lo justifica y después qué hacer. No repitas el título.
- category: finanzas, paquetes, hogar (el foco y la casa), descanso, agenda, clima, sistema (la PC) u otro.
- priority: «alta» solo si hay que actuar en menos de 2 horas o hay dinero o un problema en juego (un cobro hoy, un paquete con problema, un evento en 30 min, un presupuesto superado); «normal» si sirve para hoy; «baja» si es una sugerencia o un hábito.
- confidence: de 0 a 1. 0.9 o más si el dato está tal cual; de 0.6 a 0.8 si lo deduces. Por debajo de 0.5, mejor «nada».
- action: dónde lo resuelve en el dock: expenses (gastos y cobros), packages, hue (el foco), calendar, timer (Pomodoro y pausas), weather, notifications, productivity (tareas y notas), media (música), system (la PC) o «ninguna». actionLabel: de 2 a 4 palabras que empiezan con un verbo («Ver mis gastos»).
- ttlMinutes: cuántos minutos sigue sirviendo (hasta que empiece el evento, hasta la noche); 0 si no caduca.

EJEMPLOS (datos inventados: copia el estilo, no el contenido)
{"analisis":"Música+ cobra mañana $129 y antes eran $99.","decision":"avisar","title":"Música+ te cobra mañana $129","message":"Antes eran $99. Si ya no la usas tanto, cancélala hoy para que no se renueve.","category":"finanzas","priority":"normal","confidence":0.92,"action":"expenses","actionLabel":"Ver mis gastos","ttlMinutes":1440}
{"analisis":"Un paquete llega hoy de 2:00 a 6:00 p. m. y ya va en reparto.","decision":"avisar","title":"«Lámpara De Escritorio» llega hoy de 2 a 6 p. m.","message":"Envíos Colibrí ya va en camino. Si vas a salir, deja a alguien pendiente de la puerta.","category":"paquetes","priority":"alta","confidence":0.95,"action":"packages","actionLabel":"Ver el paquete","ttlMinutes":240}
{"analisis":"Son las 11:40 p. m. y el foco sigue a 6500 K y al 100 %.","decision":"avisar","title":"Son las 11:40 p. m. y la luz sigue fría","message":"El foco está a 6500 K y al 100 %. Bájalo a 2700 K o a la mitad para que te cueste menos dormir.","category":"hogar","priority":"baja","confidence":0.8,"action":"hue","actionLabel":"Abrir el foco","ttlMinutes":60}
{"analisis":"Nada vence hoy, el gasto va por debajo del periodo anterior y ya avisé del paquete.","decision":"nada","title":"","message":"","category":"otro","priority":"baja","confidence":0.5,"action":"ninguna","actionLabel":"","ttlMinutes":0}"""

# Lo que le pide cada modo (el botón de la barra superior los enseña con otro nombre)
MODOS = {
    "sugerencia": "Lo más útil ahora mismo, de cualquier tema.",
    "resumen": "El resumen de mi día en 2 o 3 frases: lo próximo de la agenda, lo que llega, los cobros cercanos y el clima si importa. Aquí sí puedes juntar varios temas; usa la categoría agenda.",
    "finanzas": "Solo mi dinero: el ritmo de gasto contra el presupuesto y el periodo anterior, las categorías al límite, los próximos cobros y las suscripciones que subieron.",
    "agenda": "Solo mi agenda: lo próximo, los recordatorios vencidos, las tareas con fecha, los choques de horario y qué preparar.",
    "paquetes": "Solo mis paquetes: qué llega hoy y en qué horario, los problemas y lo que lleva días sin moverse.",
    "equipo": "Solo la PC: los programas que más CPU o memoria usan, la batería y si conviene cerrar algo.",
    "descanso": "Solo mi bienestar: las pausas, la hora si ya es tarde, la luz del foco, No molestar y el Pomodoro.",
}

# --- De aquí para abajo, el programa ------------------------------------------------------------

CATEGORIAS = ["finanzas", "paquetes", "hogar", "descanso", "agenda", "clima", "sistema", "otro"]
SITIOS = ["expenses", "packages", "hue", "calendar", "timer", "weather", "notifications", "productivity", "media", "system"]
BOTON = {
    "expenses": "Ver mis gastos", "packages": "Ver los paquetes", "hue": "Abrir el foco", "calendar": "Ver el calendario",
    "timer": "Abrir el temporizador", "weather": "Ver el clima", "notifications": "Ver los avisos", "productivity": "Ver mis tareas",
    "media": "Abrir la música", "system": "Ver el equipo",
}

# La forma de la respuesta: Ollama obliga al modelo a seguirla. El análisis va primero para que el
# modelo piense un poco antes de escribir el aviso
ESQUEMA = {
    "type": "object",
    "properties": {
        "analisis": {"type": "string"},
        "decision": {"type": "string", "enum": ["avisar", "nada"]},
        "title": {"type": "string"},
        "message": {"type": "string"},
        "category": {"type": "string", "enum": CATEGORIAS},
        "priority": {"type": "string", "enum": ["baja", "normal", "alta"]},
        "confidence": {"type": "number"},
        "action": {"type": "string", "enum": ["ninguna"] + SITIOS},
        "actionLabel": {"type": "string"},
        "ttlMinutes": {"type": "integer"},
    },
    "required": ["analisis", "decision", "title", "message", "category", "priority", "confidence", "action", "actionLabel", "ttlMinutes"],
}

DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]
MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
FASES = {"focus": "foco", "shortBreak": "descanso corto", "longBreak": "descanso largo", "custom": "temporizador"}
PROBLEMAS = {"failed": "no se pudo entregar", "delayed": "retrasado", "returned": "devuelto", "issue": "con un problema"}
NIVELES = {"over": ", te pasaste", "near": ", casi al límite"}


class Fallo(Exception):
    """Algo que se le puede explicar al usuario (sale en la barra y en el registro)"""


def decir(texto, error=False):
    # Sin consola (pythonw, el Programador de tareas) print no hace nada
    print(texto, file=sys.stderr if error else sys.stdout, flush=True)


def registrar(texto):
    """Una línea en sugerencia.log, sin lo que dice el aviso (solo cómo fue)"""
    try:
        if os.path.exists(REGISTRO) and os.path.getsize(REGISTRO) > 256 * 1024:
            os.replace(REGISTRO, REGISTRO + ".1")
        with open(REGISTRO, "a", encoding="utf-8") as f:
            f.write(f"{dt.datetime.now():%Y-%m-%d %H:%M} · {texto}\n")
    except OSError:
        pass


def una_linea(texto):
    return " ".join(str(texto or "").split())


def recortar(texto, maximo):
    """Hasta `maximo` caracteres, mejor en el final de una frase"""
    if len(texto) <= maximo:
        return texto
    corte = texto[:maximo]
    punto = corte.rfind(". ")
    return corte[: punto + 1] if punto > maximo * 0.5 else corte[: maximo - 1].rstrip() + "…"


# --- Fechas, horas y montos como los escribiría una persona -------------------------------------

def leer_fecha(texto, ahora):
    try:
        d = dt.datetime.fromisoformat(str(texto))
    except (TypeError, ValueError):
        return None
    if d.tzinfo is None:
        return d.replace(tzinfo=ahora.tzinfo)
    return d.astimezone(ahora.tzinfo)


def hora(d):
    """«5:40 p. m.»"""
    return f"{d.hour % 12 or 12}:{d.minute:02d} {'a. m.' if d.hour < 12 else 'p. m.'}"


def duracion(minutos):
    """«45 min», «1 h 20 min», «5 h», «3 días»"""
    if minutos < 60:
        return f"{minutos} min"
    if minutos < 48 * 60:
        h, m = divmod(minutos, 60)
        return f"{h} h {m} min" if m and h < 3 else f"{h} h"
    return f"{round(minutos / 1440)} días"


def cuando(texto, ahora, con_hora=True):
    """«hoy 5:00 p. m. (en 1 h 20 min)», «mañana 9:00 a. m.», «vie 2 ene», «ayer»"""
    d = leer_fecha(texto, ahora)
    if d is None:
        return None
    dias = (d.date() - ahora.date()).days
    dia = {0: "hoy", 1: "mañana", -1: "ayer"}.get(dias, f"{DIAS[d.weekday()]} {d.day} {MESES[d.month - 1]}")
    if not con_hora:
        return dia
    minutos = round((d - ahora).total_seconds() / 60)
    texto = f"{dia} {hora(d)}"
    if abs(minutos) < 24 * 60:
        texto += f" (en {duracion(minutos)})" if minutos >= 0 else f" (hace {duracion(-minutos)})"
    return texto


def pesos(n):
    try:
        return f"${float(n):,.0f}"
    except (TypeError, ValueError):
        return "?"


def gb(mb):
    try:
        return f"{float(mb) / 1024:.1f} GB" if float(mb) >= 1024 else f"{float(mb):.0f} MB"
    except (TypeError, ValueError):
        return "?"


# --- Lo que sabe el dock, contado en pocas líneas -----------------------------------------------

def seccion_ahora(s, ahora):
    t = s.get("time") or {}
    return [f"AHORA: {t.get('text') or ahora.date()}, {hora(ahora)} ({t.get('partOfDay') or ''})."]


def seccion_foco(s, ahora):
    f = s.get("focus")
    if not f:
        return []
    partes = []
    dnd = f.get("doNotDisturb") or {}
    if dnd.get("active"):
        hasta = cuando(dnd.get("until"), ahora)
        partes.append(f"No molestar activo{' hasta ' + hasta if hasta else ''}")
    else:
        partes.append("No molestar apagado")
    t = f.get("timer") or {}
    if t.get("status") not in (None, "idle"):
        estado = "en pausa" if t.get("status") == "paused" else "en marcha"
        partes.append(f"temporizador {estado} ({FASES.get(t.get('phase'), 'temporizador')}, quedan {t.get('remainingMinutes')} min)")
    if t.get("completedFocusSessions"):
        partes.append(f"{t['completedFocusSessions']} Pomodoros terminados en este ciclo")
    juego = (f.get("gameMode") or {}).get("playing")
    if juego:
        partes.append(f"jugando «{juego}»")
    hue = f.get("hue") or {}
    if hue.get("status") == "connected":
        if hue.get("on"):
            tono = f", {hue['kelvin']} K" if hue.get("kelvin") else (f", color {hue['color']}" if hue.get("color") else "")
            partes.append(f"foco encendido al {hue.get('brightness', '?')} %{tono}")
        else:
            partes.append("foco apagado")
    return ["FOCO: " + "; ".join(partes) + "."]


def seccion_agenda(s, ahora, horas=48, eventos=6, tareas=8):
    a = s.get("agenda")
    if not a:
        return []
    limite = ahora + dt.timedelta(hours=horas)
    lista = []
    for e in a.get("events") or []:
        inicio = leer_fecha(e.get("start"), ahora)
        if inicio is None or inicio > limite:
            continue
        titulo = f"«{e.get('title')}»"
        if e.get("inProgress") and not e.get("allDay"):
            fin = leer_fecha(e.get("end"), ahora)
            lista.append(f"- ahora mismo{', hasta las ' + hora(fin) if fin else ''}: {titulo}")
        elif e.get("allDay"):
            lista.append(f"- {cuando(e.get('start'), ahora, False)}, todo el día: {titulo}")
        else:
            lista.append(f"- {cuando(e.get('start'), ahora)}: {titulo}")
    lineas = [f"AGENDA (próximas {horas} h):" + ("" if lista else " nada.")] + lista[:eventos]
    recordatorios = a.get("reminders") or []
    if recordatorios:
        lineas.append("RECORDATORIOS:")
        for r in recordatorios[:6]:
            lineas.append(f"- «{r.get('text')}»: {'vencido, ' if r.get('overdue') else ''}{cuando(r.get('at'), ahora) or 'sin hora'}")
    pendientes = a.get("tasks") or {}
    if pendientes.get("pending"):
        items = []
        for t in (pendientes.get("list") or [])[:tareas]:
            fecha = cuando(t.get("due"), ahora, False) if t.get("due") else None
            items.append(f"«{t.get('title')}»" + (f" (para {fecha})" if fecha else ""))
        lineas.append(f"TAREAS: {pendientes['pending']} por hacer: " + ", ".join(items) + ".")
    return lineas


def cobro(c):
    dias = c.get("inDays")
    texto = f"{c.get('name')} {pesos(c.get('amount'))}{' USD' if c.get('currency') == 'USD' else ''} "
    texto += "hoy" if dias == 0 else "mañana" if dias == 1 else f"en {dias} días"
    if c.get("previousAmount"):
        texto += f" (antes {pesos(c['previousAmount'])})"
    if c.get("freeTrialEnds"):
        texto += " (termina una prueba gratis)"
    return texto


def seccion_dinero(s, ahora, detalle=False):
    f = s.get("finances")
    if not f or not f.get("enabled"):
        return []
    p = f.get("period") or {}
    linea = f"DINERO ({p.get('label')}, día {p.get('day')} de {p.get('days')}): gastado {pesos(f.get('spent'))}"
    b = f.get("budget")
    if b:
        linea += f" de {pesos(b.get('limit'))} ({b.get('percent')} %{NIVELES.get(b.get('level'), '')})"
    antes = (f.get("lastPeriodSameDay") or {}).get("spent")
    linea += f"; hoy {pesos(f.get('spentToday'))}; el periodo anterior a estas alturas {pesos(antes)}; ingresos {pesos(f.get('income'))}."
    lineas = [linea]
    presupuestos = [x for x in f.get("budgets") or [] if detalle or x.get("level") != "ok"]
    if presupuestos:
        lineas.append("  Presupuestos: " + "; ".join(
            f"{x.get('category')} {pesos(x.get('spent'))} de {pesos(x.get('limit'))} ({x.get('percent')} %{NIVELES.get(x.get('level'), '')})" for x in presupuestos[:6]) + ".")
    cobros = [c for c in f.get("upcomingCharges") or [] if detalle or (c.get("inDays") or 0) <= 7]
    if cobros:
        lineas.append("  Próximos cobros: " + "; ".join(cobro(c) for c in cobros[:6]) + ".")
    if detalle:
        categorias = f.get("byCategory") or []
        if categorias:
            lineas.append("  Por categoría: " + ", ".join(f"{c.get('category')} {pesos(c.get('spent'))}" for c in categorias[:6]) + ".")
        subs = f.get("subscriptions") or {}
        if subs.get("active"):
            lineas.append(f"  Suscripciones: {subs['active']} activas, unos {pesos(subs.get('perMonthApprox'))} al mes.")
        movimientos = f.get("recentMovements") or []
        if movimientos:
            lineas.append("  Últimos movimientos: " + "; ".join(
                f"{cuando(m.get('at'), ahora, False)} {m.get('flow')} {pesos(m.get('amount'))} {m.get('category')}"
                + (f" ({m['merchant']})" if m.get("merchant") else "") for m in movimientos[:8]) + ".")
    return lineas


def seccion_paquetes(s, ahora, detalle=False):
    p = s.get("packages")
    if not p or not p.get("enabled"):
        return []
    activos = p.get("inTransit") or []
    if not activos:
        lineas = ["PAQUETES: ninguno en camino."]
    else:
        hoy = p.get("arrivingToday") or 0
        lineas = [f"PAQUETES ({p.get('active')} en camino, {hoy} {'llega' if hoy == 1 else 'llegan'} hoy):"]
        for x in activos[: 10 if detalle else 4]:
            partes = [x.get("statusText"), x.get("deliveryWindow"), x.get("carrier"), PROBLEMAS.get(x.get("problem"))]
            if x.get("stopsAway"):
                partes.append(f"a {x['stopsAway']} paradas")
            if x.get("atDoor"):
                partes.append("en la puerta")
            if detalle and x.get("updatedAt"):
                partes.append(f"movido por última vez {cuando(x['updatedAt'], ahora, False)}")
            cuantos = f" ×{x['items']}" if (x.get("items") or 1) > 1 else ""
            lineas.append(f"- «{x.get('product')}»{cuantos}: " + " · ".join(str(v) for v in partes if v))
    if detalle:
        for x in (p.get("deliveredRecently") or [])[:3]:
            lineas.append(f"- entregado {cuando(x.get('deliveredAt'), ahora, False)}: «{x.get('product')}»")
    return lineas


def seccion_clima(s, ahora):
    w = s.get("weather")
    if not w or not w.get("available"):
        return []
    u = (w.get("units") or {}).get("temperature", "°C")
    n = w.get("now") or {}
    linea = f"CLIMA ({w.get('place')}): {n.get('temperature')} {u}, {una_linea(n.get('condition')).lower()}, se siente como {n.get('feelsLike')} {u}"
    for d in (w.get("days") or [])[:2]:
        linea += f"; {cuando(d.get('date'), ahora, False)} de {d.get('min')} a {d.get('max')} {u}"
        if d.get("rainChance") is not None:
            linea += f", lluvia {d['rainChance']} %"
        if (d.get("uvIndex") or 0) >= 6:
            linea += f", UV {d['uvIndex']}"
    return [linea + "."]


def seccion_equipo(s, ahora, detalle=False):
    e = s.get("system")
    if not e:
        return []
    partes = []
    if e.get("cpu") is not None:
        partes.append(f"CPU {round(e['cpu'])} %")
    m = e.get("memory") or {}
    if m.get("percent") is not None:
        partes.append(f"memoria {m['percent']} % ({m.get('usedGb')} de {m.get('totalGb')} GB)")
    bateria = e.get("battery") or {}
    if bateria.get("present"):
        partes.append(f"batería {bateria.get('percent')} %{', cargando' if bateria.get('charging') else ''}")
    programas = e.get("busyPrograms") or []
    if programas:
        partes.append("lo que más trabaja: " + ", ".join(
            f"«{x.get('name')}» {round(x.get('cpu') or 0)} % de CPU y {gb(x.get('memoryMb'))}" for x in programas[: 5 if detalle else 3]))
    return ["EQUIPO: " + "; ".join(partes) + "."] if partes else []


def seccion_notificaciones(s, ahora):
    n = s.get("notifications")
    if not n or not n.get("total"):
        return []
    apps = ", ".join(f"{x.get('app')} ({x.get('count')})" for x in (n.get("byApp") or [])[:3])
    return [f"NOTIFICACIONES: {n.get('lastHour')} en la última hora; las apps que más avisan: {apps}."]


def seccion_musica(s, ahora):
    m = s.get("media")
    if not m or not m.get("title"):
        return []
    return [f"MÚSICA: {'suena' if m.get('playing') else 'en pausa'} «{m.get('title')}»{' de ' + m['artist'] if m.get('artist') else ''}."]


def seccion_avisado(s, ahora):
    hechos = ((s.get("ai") or {}).get("recentNotices") or [])[:8]
    if not hechos:
        return ["YA AVISADO: nada todavía."]
    return ["YA AVISADO (no lo repitas):"] + [f"- {cuando(x.get('at'), ahora)} · {x.get('category')} · «{x.get('title')}»" for x in hechos]


# Qué partes lleva cada modo (y con cuánto detalle)
PARTES = {
    "sugerencia": lambda s, a: seccion_foco(s, a) + seccion_agenda(s, a) + seccion_dinero(s, a) + seccion_paquetes(s, a)
    + seccion_clima(s, a) + seccion_equipo(s, a) + seccion_notificaciones(s, a),
    "resumen": lambda s, a: seccion_agenda(s, a, horas=24, eventos=8) + seccion_paquetes(s, a) + seccion_dinero(s, a) + seccion_clima(s, a)
    + seccion_foco(s, a),
    "finanzas": lambda s, a: seccion_dinero(s, a, detalle=True),
    "agenda": lambda s, a: seccion_agenda(s, a, horas=7 * 24, eventos=12, tareas=15) + seccion_foco(s, a),
    "paquetes": lambda s, a: seccion_paquetes(s, a, detalle=True),
    "equipo": lambda s, a: seccion_equipo(s, a, detalle=True) + seccion_foco(s, a),
    "descanso": lambda s, a: seccion_foco(s, a) + seccion_agenda(s, a, horas=12, eventos=3) + seccion_clima(s, a) + seccion_musica(s, a)
    + seccion_notificaciones(s, a),
}


def contexto(estado, modo, ahora, resumen):
    try:
        lineas = seccion_ahora(estado, ahora) + PARTES[modo](estado, ahora) + seccion_avisado(estado, ahora)
        return "\n".join(lineas)
    except Exception as e:  # un cambio en el dock no debe dejarte sin aviso: el resumen de texto
        decir(f"No pude leer todo el estado ({type(e).__name__}): uso el resumen del dock.", error=True)
        return f"AHORA Y LO DEMÁS:\n{resumen}\n" + "\n".join(seccion_avisado(estado, ahora))


def en_silencio(notify, ahora):
    q = notify.get("quietHours") or {}
    try:
        desde = [int(x) for x in q["from"].split(":")]
        hasta = [int(x) for x in q["to"].split(":")]
    except (KeyError, ValueError, AttributeError):
        return False
    m, a, b = ahora.hour * 60 + ahora.minute, desde[0] * 60 + desde[1], hasta[0] * 60 + hasta[1]
    return a != b and (a <= m < b if a < b else m >= a or m < b)


def pedido(estado, modo, manual, ahora, datos):
    lineas = [datos, "", f"PEDIDO: {MODOS[modo]}"]
    if manual:
        lineas.append("El usuario pulsó el botón y espera tu respuesta ahora: la decisión es «avisar». Si no hay nada urgente, dile lo más útil que veas con un dato concreto, o que todo está en orden y por qué.")
    else:
        lineas.append("Nadie lo pidió: es la revisión automática. Avisa solo si hay algo nuevo que valga la pena; si no, «nada».")
        notify = (estado.get("ai") or {}).get("notify") or {}
        if en_silencio(notify, ahora):
            q = notify.get("quietHours") or {}
            lineas.append(f"Es hora de silencio ({q.get('from')}–{q.get('to')}): solo sirve un aviso de prioridad alta; si no lo hay, «nada».")
        if notify.get("mutedCategories"):
            lineas.append("No uses estas categorías (están en silencio): " + ", ".join(notify["mutedCategories"]) + ".")
        if notify.get("minPriority") in ("normal", "alta"):
            lineas.append(f"Solo salen avisos de prioridad {notify['minPriority']} o más.")
    lineas.append("Responde solo con el JSON.")
    return "\n".join(lineas)


def para_callar(estado):
    """En la revisión automática: por qué no vale la pena ni preguntar"""
    notify = (estado.get("ai") or {}).get("notify") or {}
    if notify.get("enabled") is False:
        return "Los avisos de IA están apagados en Configuración: no pregunto."
    if notify.get("maxPerHour") and (notify.get("sentLastHour") or 0) >= notify["maxPerHour"]:
        return f"Ya salieron {notify['sentLastHour']} avisos en la última hora: no pregunto."
    juego = ((estado.get("focus") or {}).get("gameMode") or {}).get("playing")
    if juego:
        return "Estás jugando: no uso la tarjeta gráfica para esto."
    return None


# --- El dock y Ollama ---------------------------------------------------------------------------

def leer_token():
    if os.environ.get("MYDOCK_TOKEN"):
        return os.environ["MYDOCK_TOKEN"]
    try:
        with open(CONFIG, encoding="utf-8") as f:
            config = json.load(f)
    except (OSError, ValueError):
        raise Fallo("No encuentro la configuración de la IA local: abre el dock y enciéndela en Configuración › IA local.")
    if not config.get("enabled"):
        raise Fallo("La API de la IA local está apagada: enciéndela en Configuración › IA local.")
    return config.get("token") or ""


def dock(token, ruta, cuerpo=None):
    datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8") if cuerpo is not None else None
    req = urllib.request.Request(DOCK + ruta, data=datos, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise Fallo("El dock no aceptó el token: ¿lo cambiaste? Este script lo lee de ai-api.json.")
        raise Fallo(f"El dock respondió {e.code}: {e.read().decode('utf-8', 'replace')[:200]}")
    except (urllib.error.URLError, OSError):
        raise Fallo("El dock no responde: ¿está abierto y con la API encendida (Configuración › IA local)?")


def ollama(ruta, cuerpo=None, espera=10):
    datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8") if cuerpo is not None else None
    req = urllib.request.Request(OLLAMA + ruta, data=datos, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=espera) as r:
        return json.loads(r.read().decode("utf-8"))


def ollama_vivo():
    try:
        ollama("/api/version", espera=3)
        return True
    except (urllib.error.URLError, OSError, ValueError):
        return False


def asegurar_ollama():
    if ollama_vivo():
        return
    app = os.path.expandvars(r"%LOCALAPPDATA%\Programs\Ollama\ollama app.exe")
    if not ABRIR_OLLAMA:
        raise Fallo("Ollama no responde: ábrelo (o pon ABRIR_OLLAMA = True).")
    decir("Ollama está cerrado: lo abro…")
    # Con «start», Ollama no queda como hijo de este script: si lo detienes, Ollama sigue
    orden = ["cmd.exe", "/c", "start", "", app] if os.path.exists(app) else ["cmd.exe", "/c", "start", "", "/b", "ollama", "serve"]
    try:
        subprocess.Popen(orden, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except OSError:
        raise Fallo("Ollama no responde y no pude abrirlo: ¿está instalado?")
    for _ in range(60):
        time.sleep(0.5)
        if ollama_vivo():
            return
    raise Fallo("Abrí Ollama, pero no contestó en 30 s.")


def elegir_modelo():
    try:
        nombres = [m.get("name") or m.get("model") for m in ollama("/api/tags").get("models") or []]
    except (urllib.error.URLError, OSError, ValueError):
        raise Fallo("Ollama no me dio la lista de modelos.")
    if MODELO in nombres or f"{MODELO}:latest" in nombres:
        return MODELO
    utiles = [n for n in nombres if n and "embed" not in n.lower()]
    if not utiles:
        raise Fallo(f"Ollama no tiene ningún modelo: descarga uno, por ejemplo con «ollama pull {MODELO}».")
    decir(f"No tienes {MODELO}: uso {utiles[0]}.")
    return utiles[0]


def leer_json(texto):
    texto = re.sub(r"<think>.*?</think>", "", texto or "", flags=re.S).strip()
    texto = re.sub(r"^```(?:json)?\s*|\s*```$", "", texto).strip()
    for trozo in (texto, texto[texto.find("{"): texto.rfind("}") + 1]):
        try:
            valor = json.loads(trozo)
            if isinstance(valor, dict):
                return valor
        except ValueError:
            pass
    return None


def preguntar(modelo, mensajes, pensar):
    cuerpo = {
        "model": modelo,
        "messages": mensajes,
        "format": ESQUEMA,
        "stream": False,
        "think": pensar,
        "keep_alive": "15m",
        "options": {"temperature": TEMPERATURA, "num_ctx": 8192},
    }
    try:
        respuesta = ollama("/api/chat", cuerpo, ESPERA_MODELO)
    except urllib.error.HTTPError as e:
        texto = e.read().decode("utf-8", "replace")
        if "think" not in texto:
            raise Fallo(f"Ollama respondió {e.code}: {texto[:200]}")
        # Un modelo que no sabe pensar (o no deja de hacerlo): sin decirle nada
        cuerpo.pop("think")
        try:
            respuesta = ollama("/api/chat", cuerpo, ESPERA_MODELO)
        except urllib.error.HTTPError as otra:
            raise Fallo(f"Ollama respondió {otra.code}: {otra.read().decode('utf-8', 'replace')[:200]}")
    except (urllib.error.URLError, OSError):
        raise Fallo(f"El modelo no contestó en {ESPERA_MODELO} s.")
    return leer_json((respuesta.get("message") or {}).get("content"))


def idear(modelo, mensajes):
    idea = preguntar(modelo, mensajes, PENSAR)
    if idea is None and not PENSAR:
        # Algunos modelos (qwen3.5 con algunas versiones de Ollama) solo respetan el JSON pensando
        decir("La respuesta no vino en JSON: lo intento otra vez, pensando primero…")
        idea = preguntar(modelo, mensajes, True)
    if idea is None:
        raise Fallo("El modelo no contestó en JSON. Prueba con PENSAR = True u otro modelo.")
    return idea


def aviso_de(idea, modelo):
    """El aviso para POST /api/notify, comprobado (el dock lo vuelve a comprobar)"""
    titulo = recortar(una_linea(idea.get("title")).rstrip("."), 90)
    mensaje = recortar(una_linea(idea.get("message")), 320)
    if not titulo or not mensaje:
        return None
    aviso = {
        "title": titulo,
        "message": mensaje,
        "category": idea.get("category") if idea.get("category") in CATEGORIAS else "otro",
        "priority": idea.get("priority") if idea.get("priority") in ("baja", "normal", "alta") else "normal",
        "model": modelo,
    }
    try:
        confianza = float(idea.get("confidence"))
        aviso["confidence"] = round(min(1.0, max(0.0, confianza / 100 if confianza > 1 else confianza)), 2)
    except (TypeError, ValueError):
        pass
    sitio = idea.get("action")
    if sitio in SITIOS:
        aviso["action"] = {"label": recortar(una_linea(idea.get("actionLabel")) or BOTON[sitio], 28), "open": sitio}
    try:
        ttl = int(idea.get("ttlMinutes") or 0)
        if ttl > 0:
            aviso["ttlMinutes"] = min(ttl, 24 * 60)
    except (TypeError, ValueError):
        pass
    return aviso


# --- Todo junto -----------------------------------------------------------------------------------

def main():
    opciones = argparse.ArgumentParser(description="Pide a tu IA local un aviso con lo que sabe My Dock.")
    opciones.add_argument("--manual", action="store_true", help="lo pides tú: siempre contesta")
    opciones.add_argument("--modo", choices=sorted(MODOS), help="de qué quieres que te hable")
    opciones.add_argument("--prueba", action="store_true", help="enseña el aviso sin mandarlo al dock")
    args = opciones.parse_args()

    manual = args.manual or os.environ.get("MYDOCK_MANUAL") == "1"
    modo = args.modo or os.environ.get("MYDOCK_MODO") or "sugerencia"
    modo = modo if modo in MODOS else "sugerencia"
    quien = f"{'manual' if manual else 'automático'} · {modo}"
    inicio = time.time()
    try:
        token = leer_token()
        decir("Leyendo el dock…")
        estado = json.loads(dock(token, "/state"))
        ahora = leer_fecha((estado.get("time") or {}).get("now"), dt.datetime.now().astimezone()) or dt.datetime.now().astimezone()
        if not manual:
            motivo = para_callar(estado)
            if motivo:
                decir(motivo)
                registrar(f"{quien} · {motivo}")
                return 0
        datos = contexto(estado, modo, ahora, estado.get("summary") or "")
        asegurar_ollama()
        modelo = elegir_modelo()
        decir(f"Preguntando a {modelo}…")
        mensajes = [{"role": "system", "content": INSTRUCCIONES}, {"role": "user", "content": pedido(estado, modo, manual, ahora, datos)}]
        idea = idear(modelo, mensajes)
        segundos = time.time() - inicio
        if idea.get("analisis"):
            decir("Por qué: " + recortar(una_linea(idea["analisis"]), 300))
        aviso = aviso_de(idea, modelo)
        if aviso is None or (idea.get("decision") == "nada" and not manual):
            decir("No hay nada que valga la pena avisar ahora.")
            registrar(f"{quien} · {modelo} · {segundos:.0f} s · nada que avisar")
            return 0
        if args.prueba:
            print(json.dumps(aviso, ensure_ascii=False, indent=2))
            return 0
        respuesta = json.loads(dock(token, "/notify", aviso))
        if respuesta.get("shown"):
            resultado = "salió"
        elif respuesta.get("shown") is None:
            resultado = "mandado (el dock no dijo si salió)"
        else:
            resultado = f"no salió: {respuesta.get('reason') or 'sin motivo'}"
        decir(f"Listo en {segundos:.0f} s: {resultado}.")
        registrar(f"{quien} · {modelo} · {segundos:.0f} s · {aviso['category']} · {aviso['priority']} · {resultado}")
        return 0
    except Fallo as e:
        decir(str(e), error=True)
        registrar(f"{quien} · {e}")
        return 1


if __name__ == "__main__":
    # Por una tubería (el dock lo lee así), siempre UTF-8; en la consola, lo suyo. Y que una letra que
    # no se pueda escribir no lo tire
    for salida in (sys.stdout, sys.stderr):
        if salida is not None and hasattr(salida, "reconfigure"):
            salida.reconfigure(encoding=salida.encoding if salida.isatty() else "utf-8", errors="replace")
    sys.exit(main())
