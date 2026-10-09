"""Automatización dentro de clips (envolventes de clip), en Session y en el Arrangement."""

from ..dispatcher import Command
from ..protocol import BAD_REQUEST, NOT_FOUND, UNSUPPORTED, ProtocolError
from .lookup import get_clip_ref, get_device, get_track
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
    clip = get_clip_ref(ctx.song, params)
    if not hasattr(clip, "create_automation_envelope"):
        raise ProtocolError(UNSUPPORTED, "this Live version has no clip automation API")
    return track, clip, resolve_parameter(track, track_index, params["parameter"])


def _envelope_steps_for(parameter, params, length):
    """Escalones de la envolvente pedida, ya resueltos al valor interno del parámetro."""
    if not getattr(parameter, "is_enabled", True):
        raise ProtocolError(BAD_REQUEST, f"'{parameter.name}' is disabled (a macro may control it)")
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
    return points, steps


def _write_steps(clip, parameter, steps):
    # Reemplaza la automatización que hubiera (con un undo vuelve la anterior).
    # Envelope.insert_step(inicio, largo, valor): así lo usan los scripts de Push y Move.
    clip.clear_envelope(parameter)
    try:
        envelope = clip.automation_envelope(parameter) or clip.create_automation_envelope(parameter)
    except RuntimeError as error:
        raise ProtocolError(BAD_REQUEST, f"Live refused the envelope: {error}") from None
    for start, size, value in steps:
        envelope.insert_step(start, size, value)


def _track_parameters(track):
    """Todo lo automatizable de un track: mixer y parámetros de sus devices."""
    mixer = track.mixer_device
    yield mixer.volume
    yield mixer.panning
    yield from mixer.sends
    for device in track.devices:
        yield from device.parameters


def _sample_envelope(envelope, length, step):
    """Lee una envolvente existente como escalones (Live no da sus puntos, solo valores)."""
    steps = []
    time = 0.0
    while time < length - _EPSILON:
        size = min(step, length - time)
        value = envelope.value_at_time(time)
        if value is not None:
            steps.append((time, size, float(value)))
        time += step
    return steps


def _copy_notes(ctx, source, target):
    """Copia las notas con todos sus atributos (probabilidad, desvío de velocity...)."""
    make_note = ctx.live.Clip.MidiNoteSpecification
    notes = source.get_notes_extended(0, 128, 0.0, 1000000.0)
    specs = []
    for note in notes:
        extra = {
            name: getattr(note, name)
            for name in ("probability", "velocity_deviation", "release_velocity")
            if hasattr(note, name)
        }
        specs.append(
            make_note(
                pitch=note.pitch,
                start_time=float(note.start_time),
                duration=float(note.duration),
                velocity=float(note.velocity),
                mute=bool(note.mute),
                **extra,
            )
        )
    if specs:
        target.add_new_notes(tuple(specs))


def _free_slot(song, track):
    """Un slot vacío del track; si no hay, una escena temporal al final."""
    for index, slot in enumerate(track.clip_slots):
        if not slot.has_clip:
            return index, False
    song.create_scene(-1)
    return len(list(song.scenes)) - 1, True


def _rewrite_arrangement_clip(ctx, track, clip, parameter, steps):
    """Live no crea envolventes en clips del Arrangement (verificado en 12.4.1: "Not a session
    clip"). Se arma una copia en un slot de Session con las mismas notas, el loop y las demás
    envolventes, se escribe ahí y se pone en el mismo lugar del Arrangement. Todo en un paso
    de undo. steps None = solo borrar la envolvente de `parameter`.
    """
    if not clip.is_midi_clip:
        raise ProtocolError(
            UNSUPPORTED,
            "automation on Arrangement audio clips is not possible through Live's API; "
            "automate a Session clip and copy it to the Arrangement",
        )
    start, end = float(clip.start_time), float(clip.end_time)
    length = float(clip.length)
    # Un clip que repite su loop en el Arrangement se rearma como copias del loop una detrás
    # de otra: suena igual (la envolvente del clip también se repite con el loop).
    repeats = (end - start) / length
    whole = abs(repeats - round(repeats)) < 1e-3 and round(repeats) >= 1
    if not whole or float(getattr(clip, "loop_start", 0.0)) > 1e-6:
        raise ProtocolError(
            UNSUPPORTED,
            f"the clip plays {end - start:g} beats but loops {length:g} from beat "
            f"{float(getattr(clip, 'loop_start', 0.0)):g}; set its loop to the whole clip "
            "first, or automate a Session clip and copy it",
        )
    # Las demás envolventes del clip, leídas como escalones de 1/16 (TODO(verify-lom): Live
    # deja leerlas en clips del Arrangement aunque no deje crearlas).
    kept, unreadable = [], False
    for other in _track_parameters(track):
        if other is parameter:
            continue
        try:
            envelope = clip.automation_envelope(other)
        except RuntimeError:
            unreadable = True
            break
        if envelope is not None:
            kept.append((other, _sample_envelope(envelope, length, 0.25)))

    song = ctx.song
    slot_index, temporary_scene = _free_slot(song, track)
    slot = list(track.clip_slots)[slot_index]
    slot.create_clip(length)
    copy = slot.clip
    try:
        copy.name = clip.name
        if hasattr(clip, "color"):
            copy.color = clip.color
        copy.looping = clip.looping
        _copy_notes(ctx, clip, copy)
        for other, other_steps in kept:
            _write_steps(copy, other, other_steps)
        if steps is not None:
            _write_steps(copy, parameter, steps)
        muted = bool(getattr(clip, "muted", False))
        track.delete_clip(clip)
        for repeat in range(int(round(repeats))):
            placed = track.duplicate_clip_to_arrangement(copy, start + repeat * length)
            if muted and placed is not None:
                placed.muted = True
    finally:
        slot.delete_clip()
        if temporary_scene:
            song.delete_scene(slot_index)
    return None if unreadable else len(kept)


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
    track, clip, parameter = _envelope_target(ctx, params)
    points, steps = _envelope_steps_for(parameter, params, float(clip.length))
    result = {
        "parameter": parameter.name,
        "steps": len(steps),
        "first": display(parameter, points[0][1]),
        "last": display(parameter, points[-1][1]),
    }
    if "arrangement_index" in params:
        result["kept_envelopes"] = _rewrite_arrangement_clip(ctx, track, clip, parameter, steps)
    else:
        _write_steps(clip, parameter, steps)
    return result


def clear_clip_envelope(ctx, params):
    track, clip, parameter = _envelope_target(ctx, params)
    if "arrangement_index" in params:
        kept = _rewrite_arrangement_clip(ctx, track, clip, parameter, None)
        return {"parameter": parameter.name, "kept_envelopes": kept}
    clip.clear_envelope(parameter)
    return {"parameter": parameter.name}


COMMANDS = (
    Command("set_clip_envelope", set_clip_envelope, undoable=True),
    Command("clear_clip_envelope", clear_clip_envelope, undoable=True),
)
