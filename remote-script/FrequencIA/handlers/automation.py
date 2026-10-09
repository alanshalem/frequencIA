"""Automatización dentro de clips de Session (envolventes de clip)."""

from ..dispatcher import Command
from ..protocol import BAD_REQUEST, NOT_FOUND, UNSUPPORTED, ProtocolError
from .lookup import get_clip, get_device, get_track
from .parameters import display, resolve_value

_EPSILON = 1e-9


def resolve_parameter(track, track_index, ref):
    """Parámetro de un device ({device_index, parameter_index}) o del mixer ({mixer})."""
    by_device = "device_index" in ref or "parameter_index" in ref
    if by_device == ("mixer" in ref):
        raise ProtocolError(BAD_REQUEST, "parameter: pass device_index + parameter_index, or mixer")
    if by_device:
        if "device_index" not in ref or "parameter_index" not in ref:
            raise ProtocolError(
                BAD_REQUEST, "parameter: pass both device_index and parameter_index"
            )
        device = get_device(track, track_index, ref["device_index"])
        parameters = list(device.parameters)
        index = ref["parameter_index"]
        if not 0 <= index < len(parameters):
            raise ProtocolError(
                NOT_FOUND, f"parameter {index} does not exist ({len(parameters)} parameters)"
            )
        return parameters[index]
    mixer = track.mixer_device
    if ref["mixer"] == "volume":
        return mixer.volume
    if ref["mixer"] == "pan":
        return mixer.panning
    if "send_index" not in ref:
        raise ProtocolError(BAD_REQUEST, "parameter: mixer 'send' needs send_index")
    sends = list(mixer.sends)
    if not 0 <= ref["send_index"] < len(sends):
        raise ProtocolError(
            NOT_FOUND, f"send {ref['send_index']} does not exist ({len(sends)} return tracks)"
        )
    return sends[ref["send_index"]]


def _envelope_target(ctx, params):
    track_index = params["track_index"]
    track = get_track(ctx.song, track_index)
    clip = get_clip(ctx.song, track_index, params["scene_index"])
    if not hasattr(clip, "create_automation_envelope"):
        raise ProtocolError(UNSUPPORTED, "this Live version has no clip automation API")
    return clip, resolve_parameter(track, track_index, params["parameter"])


def envelope_steps(points, step, end):
    """Escalones (inicio, largo, valor): rampas lineales entre puntos, valor fijo fuera."""
    first_time, first_value = points[0]
    if first_time > _EPSILON:
        yield (0.0, first_time, first_value)
    for (t0, v0), (t1, v1) in zip(points, points[1:]):
        time = t0
        while time < t1 - _EPSILON:
            length = min(step, t1 - time)
            yield (time, length, v0 + (v1 - v0) * (time - t0) / (t1 - t0))
            time += step
    last_time, last_value = points[-1]
    if last_time < end - _EPSILON:
        yield (last_time, end - last_time, last_value)


def set_clip_envelope(ctx, params):
    clip, parameter = _envelope_target(ctx, params)
    if not getattr(parameter, "is_enabled", True):
        raise ProtocolError(BAD_REQUEST, f"'{parameter.name}' is disabled (a macro may control it)")
    length = float(clip.length)
    points = []
    for point in params["points"]:
        if point["time"] > length:
            raise ProtocolError(
                BAD_REQUEST, f"point at beat {point['time']} is past the clip end ({length} beats)"
            )
        value_spec = {key: point[key] for key in ("value", "display_value") if key in point}
        points.append((float(point["time"]), resolve_value(parameter, value_spec)))
    points.sort(key=lambda point: point[0])
    steps = list(envelope_steps(points, params.get("step", 0.25), length))
    if parameter.is_quantized:
        steps = [(start, size, float(round(value))) for start, size, value in steps]
    # Reemplaza la automatización que hubiera (con un undo vuelve la anterior).
    # Envelope.insert_step(inicio, largo, valor): así lo usan los scripts de Push y Move.
    clip.clear_envelope(parameter)
    envelope = clip.automation_envelope(parameter) or clip.create_automation_envelope(parameter)
    for start, size, value in steps:
        envelope.insert_step(start, size, value)
    return {
        "parameter": parameter.name,
        "steps": len(steps),
        "first": display(parameter, points[0][1]),
        "last": display(parameter, points[-1][1]),
    }


def clear_clip_envelope(ctx, params):
    clip, parameter = _envelope_target(ctx, params)
    clip.clear_envelope(parameter)
    return {"parameter": parameter.name}


COMMANDS = (
    Command("set_clip_envelope", set_clip_envelope, undoable=True),
    Command("clear_clip_envelope", clear_clip_envelope, undoable=True),
)
