"""get_session_audit: foto técnica de solo lectura del set (routing, mixer, latencia, clips).

Todo lo que una versión de Live no expone vuelve null: nunca es un error.
"""

from ..dispatcher import Command
from .lookup import color_hex
from .parameters import display
from .song import _group_index
from .tracks import _is_on


def _routing(track, prefix):
    def name(kind):
        return getattr(getattr(track, f"{prefix}_routing_{kind}", None), "display_name", None)

    return {"type": name("type"), "channel": name("channel")}


def _parameter(parameter):
    if parameter is None:
        return {"value": None, "display": None}
    value = getattr(parameter, "value", None)
    return {
        "value": None if value is None else float(value),
        "display": None if value is None else display(parameter, value),
    }


def _clip_file(clip):
    return {
        "name": clip.name,
        "file_path": getattr(clip, "file_path", None),
        "sample_rate": getattr(clip, "sample_rate", None),
    }


def _clips(track, attribute):
    # Live 12 lanza RuntimeError (no AttributeError) al pedir clips de master, returns y grupos.
    try:
        return list(getattr(track, attribute, ()))
    except RuntimeError:
        return []


def _entry(song, index, track, kind):
    mixer = getattr(track, "mixer_device", None)
    returns = list(song.return_tracks)
    sends = list(getattr(mixer, "sends", ()))
    has_color = getattr(track, "color", None) is not None
    return {
        "index": index,
        "kind": kind,
        "name": track.name,
        "color": color_hex(track) if has_color else None,
        "is_group": bool(getattr(track, "is_foldable", False)),
        "group_index": _group_index(track, list(song.tracks)) if kind == "track" else None,
        "mute": None if kind == "master" else bool(track.mute),
        "solo": None if kind == "master" else bool(track.solo),
        "input_routing": _routing(track, "input"),
        "output_routing": _routing(track, "output"),
        "volume": _parameter(getattr(mixer, "volume", None)),
        "pan": _parameter(getattr(mixer, "panning", None)),
        "sends": [
            {
                "index": send_index,
                "return_name": returns[send_index].name if send_index < len(returns) else "",
                **_parameter(send),
            }
            for send_index, send in enumerate(sends)
        ],
        "devices": [
            {
                "index": device_index,
                "name": device.name,
                "class_name": device.class_name,
                "is_on": _is_on(device),
                "latency_in_samples": getattr(device, "latency_in_samples", None),
                "latency_in_ms": getattr(device, "latency_in_ms", None),
            }
            for device_index, device in enumerate(track.devices)
        ],
        "session_clips": [
            {"scene_index": scene_index, **_clip_file(slot.clip)}
            for scene_index, slot in enumerate(_clips(track, "clip_slots"))
            if slot.has_clip and not slot.clip.is_midi_clip
        ],
        # Track.arrangement_clips existe desde Live 11.0.
        "arrangement_clips": [
            {
                "arrangement_index": clip_index,
                "start_time": float(clip.start_time),
                "end_time": float(clip.end_time),
                **_clip_file(clip),
            }
            for clip_index, clip in enumerate(_clips(track, "arrangement_clips"))
            if not clip.is_midi_clip
        ],
    }


def get_session_audit(ctx, params):
    song = ctx.song
    return {
        "tracks": [_entry(song, i, t, "track") for i, t in enumerate(song.tracks)],
        "returns": [_entry(song, i, t, "return") for i, t in enumerate(song.return_tracks)],
        "master": _entry(song, 0, song.master_track, "master"),
    }


COMMANDS = (Command("get_session_audit", get_session_audit, undoable=False),)
