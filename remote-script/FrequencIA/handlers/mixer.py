from ..dispatcher import Command
from ..protocol import BAD_REQUEST, NOT_FOUND, ProtocolError
from .lookup import get_return_track, get_track
from .parameters import display, resolve_value

_TARGETS = ("track_index", "return_index", "master")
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
    given = [key for key in _TARGETS if key in params]
    if len(given) != 1:
        raise ProtocolError(BAD_REQUEST, "pass exactly one of track_index, return_index or master")
    if given[0] == "track_index":
        return get_track(song, params["track_index"]), "track"
    if given[0] == "return_index":
        return get_return_track(song, params["return_index"]), "return"
    return song.master_track, "master"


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


COMMANDS = (Command("set_mixer", set_mixer, undoable=True),)
