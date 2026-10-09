"""De "como lo muestra Live" ("800 Hz", "-6.0 dB", "1.20 kHz") al valor interno.

Los parámetros de Live tienen un valor interno (entre min y max) que no siempre está en
las unidades que se ven: un filtro puede ir de 0 a 1 y mostrar "20.0 Hz" ... "18.5 kHz".
Para que el modelo no calcule escalas, se busca el valor interno cuyo texto (según el
propio Live, con str_for_value) coincide con el pedido. Asume que el texto crece o decrece
de forma monótona con el valor, que es lo normal en los parámetros continuos.
"""

import math
import re

_NUMBER = re.compile(r"([-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)|[-+]?inf)\s*([a-zA-Zµ%°]*)")
# Unidad → (familia, factor a la unidad base de la familia).
_UNITS = {
    "hz": ("freq", 1.0),
    "khz": ("freq", 1000.0),
    "ms": ("time", 0.001),
    "s": ("time", 1.0),
    "sec": ("time", 1.0),
    "db": ("db", 1.0),
    "%": ("percent", 1.0),
    "st": ("semitones", 1.0),
    "ct": ("cents", 1.0),
    "°": ("degrees", 1.0),
    "": ("plain", 1.0),
}
_SEARCH_STEPS = 48


def parse_display(text):
    """ "1.20 kHz" → (1200.0, "freq"). None si no hay un número reconocible."""
    match = _NUMBER.search(text.strip())
    if match is None:
        return None
    number, unit = match.group(1).replace(",", "."), match.group(2).lower()
    family, factor = _UNITS.get(unit, (unit, 1.0))
    if number.lstrip("+-") == "inf":
        value = -math.inf if number.startswith("-") else math.inf
    else:
        value = float(number)
    return value * factor, family


class DisplayValueError(ValueError):
    pass


def solve_display_value(minimum, maximum, to_text, target_text):
    """Valor interno en [minimum, maximum] cuyo texto se acerca más a target_text."""
    target = parse_display(target_text)
    if target is None:
        raise DisplayValueError(f"'{target_text}' has no number; pass a numeric value instead")
    low_display = parse_display(to_text(minimum))
    high_display = parse_display(to_text(maximum))
    if low_display is None or high_display is None:
        raise DisplayValueError("this parameter does not show numbers; pass a numeric value")
    target_value, target_family = target
    if target_family not in ("plain", low_display[1]):
        raise DisplayValueError(
            f"'{target_text}' does not match the parameter units "
            f"(it shows values like '{to_text(minimum)}')"
        )
    if math.isinf(target_value):
        return minimum if (target_value < 0) == (low_display[0] <= high_display[0]) else maximum

    increasing = low_display[0] <= high_display[0]
    low, high = minimum, maximum
    for _ in range(_SEARCH_STEPS):
        middle = (low + high) / 2
        shown = parse_display(to_text(middle))
        if shown is None:
            break
        if (shown[0] < target_value) == increasing:
            low = middle
        else:
            high = middle
    best = min(
        (low, high),
        key=lambda value: abs((parse_display(to_text(value)) or (math.inf, ""))[0] - target_value),
    )
    return best
