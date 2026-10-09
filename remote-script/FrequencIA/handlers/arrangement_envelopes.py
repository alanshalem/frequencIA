"""Envolventes de los clips del Arrangement que puso el script.

Live no deja leer (ni crear) envolventes de clips del Arrangement por la API: en 12.4.1
automation_envelope devuelve None aunque la curva exista y suene (medido con live:check).
Para no perder curvas al rearmar un clip, el script recuerda las que escribió, por identidad
del clip que dejó en el Arrangement. Si el usuario deshace, Live vuelve a poner otro clip y la
memoria de ese clip deja de valer sola. Se pierde al reiniciar Live o recargar el script.
"""

_ENVELOPES = {}


def identity(live_object):
    # Los wrappers Python del LOM no son únicos: _live_ptr sí (TODO(verify-lom) en Live 11).
    pointer = getattr(live_object, "_live_ptr", None)
    return pointer if pointer is not None else id(live_object)


def remember(clip, envelopes):
    """envelopes: lista de (parámetro, escalones)."""
    _ENVELOPES[identity(clip)] = [(parameter, list(steps)) for parameter, steps in envelopes]


def recall(clip):
    """Las envolventes conocidas del clip, o None si el script no sabe si tiene."""
    known = _ENVELOPES.get(identity(clip))
    return None if known is None else list(known)


def forget(clip):
    _ENVELOPES.pop(identity(clip), None)


def clear():
    _ENVELOPES.clear()


def track_parameters(track):
    """Todo lo automatizable de un track: mixer y parámetros de sus devices."""
    mixer = track.mixer_device
    yield mixer.volume
    yield mixer.panning
    yield from mixer.sends
    for device in track.devices:
        yield from device.parameters


def sample_envelope(envelope, length, step=0.25):
    """Lee una envolvente como escalones (Live no da sus puntos, solo valores)."""
    steps = []
    time = 0.0
    while time < length - 1e-9:
        size = min(step, length - time)
        value = envelope.value_at_time(time)
        if value is not None:
            steps.append((time, size, float(value)))
        time += step
    return steps


def read_envelopes(track, clip, skip=None):
    """Las envolventes que Live deja leer de un clip (en Session, todas)."""
    found = []
    length = float(clip.length)
    skipped = None if skip is None else identity(skip)
    for parameter in track_parameters(track):
        if skipped is not None and identity(parameter) == skipped:
            continue
        try:
            envelope = clip.automation_envelope(parameter)
        except RuntimeError:
            continue
        if envelope is not None:
            found.append((parameter, sample_envelope(envelope, length)))
    return found
