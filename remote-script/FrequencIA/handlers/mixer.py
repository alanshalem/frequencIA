from ..dispatcher import Command
from ..protocol import BAD_REQUEST, NOT_FOUND, UNSUPPORTED, ProtocolError
from .lookup import get_track_target
from .parameters import display, resolve_value

_CHANGES = ("volume", "pan", "sends", "mute", "solo", "arm")


def mixer_summary(song, track, kind):
    """Estado del mixer como lo muestra Live. kind: "track", "return" o "master"."""
    mixer = track.mixer_device
    returns = list(song.return_tracks)
    return {
        "volume": display(mixer.volume, mixer.volume.value),
        "pan": display(mixer.panning, mixer.panning.value),
        "sends": [
            {
                "index": index,
                "return_name": returns[index].name if index < len(returns) else "",
                "level": display(send, send.value),
            }
            for index, send in enumerate(mixer.sends)
        ],
        "mute": None if kind == "master" else bool(track.mute),
        "solo": None if kind == "master" else bool(track.solo),
        "arm": bool(track.arm) if kind == "track" and track.can_be_armed else None,
    }


def _target(song, params):
    track, kind, _ = get_track_target(song, params)
    return track, kind


def _send(mixer, index):
    sends = list(mixer.sends)
    if not 0 <= index < len(sends):
        raise ProtocolError(
            NOT_FOUND, f"send {index} does not exist (the set has {len(sends)} return tracks)"
        )
    return sends[index]


def set_mixer(ctx, params):
    track, kind = _target(ctx.song, params)
    if not any(key in params for key in _CHANGES):
        raise ProtocolError(BAD_REQUEST, f"nothing to change: pass one of {', '.join(_CHANGES)}")
    if kind == "master" and any(key in params for key in ("mute", "solo", "arm")):
        raise ProtocolError(BAD_REQUEST, "the master track has no mute, solo or arm")
    if "arm" in params and not (kind == "track" and track.can_be_armed):
        raise ProtocolError(BAD_REQUEST, "this track cannot be armed")
    mixer = track.mixer_device
    # Primero se resuelven todos los valores: si uno es inválido, no se cambia nada.
    updates = []
    if "volume" in params:
        volume = resolve_value(mixer.volume, {"display_value": params["volume"]})
        updates.append((mixer.volume, volume))
    if "pan" in params:
        updates.append((mixer.panning, resolve_value(mixer.panning, {"value": params["pan"]})))
    for send in params.get("sends", ()):
        parameter = _send(mixer, send["index"])
        updates.append((parameter, resolve_value(parameter, {"display_value": send["level"]})))
    for parameter, value in updates:
        parameter.value = value
    for key in ("mute", "solo", "arm"):
        if key in params:
            setattr(track, key, params[key])
    return mixer_summary(ctx.song, track, kind)


def get_meters(ctx, params):
    song = ctx.song
    # Track.output_meter_level: pico de salida (0..1, la escala del medidor de Live).
    # TODO(verify-lom): la relación con dBFS se mide en live:check.
    if not hasattr(song.master_track, "output_meter_level"):
        raise ProtocolError(UNSUPPORTED, "this Live version has no output meters in the API")

    def levels(tracks):
        return [
            {"index": index, "name": track.name, "level": float(track.output_meter_level)}
            for index, track in enumerate(tracks)
        ]

    return {
        "is_playing": bool(song.is_playing),
        "tracks": levels(song.tracks),
        "returns": levels(song.return_tracks),
        "master": float(song.master_track.output_meter_level),
    }


COMMANDS = (
    Command("set_mixer", set_mixer, undoable=True),
    Command("get_meters", get_meters, undoable=False),
)
