from ..dispatcher import Command
from ..protocol import BAD_REQUEST, NOT_FOUND, ProtocolError
from .devices import DEVICE_ON
from .lookup import color_hex, get_track, track_type
from .mixer import mixer_summary


def _create_track(song, params, create):
    index = params.get("index", -1)
    count = len(song.tracks)
    if index > count:
        raise ProtocolError(NOT_FOUND, f"index must be -1 or 0..{count}, got {index}")
    # -1 agrega al final: verificado en Live 12.4.1. TODO(verify-lom): confirmar en Live 11.
    create(index)
    track_index = count if index == -1 else index
    track = song.tracks[track_index]
    if "name" in params:
        track.name = params["name"]
    return {"track_index": track_index, "name": track.name}


def create_midi_track(ctx, params):
    return _create_track(ctx.song, params, ctx.song.create_midi_track)


def create_audio_track(ctx, params):
    return _create_track(ctx.song, params, ctx.song.create_audio_track)


def create_return_track(ctx, params):
    song = ctx.song
    song.create_return_track()
    return_index = len(song.return_tracks) - 1
    track = song.return_tracks[return_index]
    if "name" in params:
        track.name = params["name"]
    return {"return_index": return_index, "name": track.name}


def delete_track(ctx, params):
    song = ctx.song
    track = get_track(song, params["track_index"])
    name = track.name
    try:
        song.delete_track(params["track_index"])
    except Exception as error:
        raise ProtocolError(BAD_REQUEST, f"Live could not delete '{name}': {error}") from None
    return {"deleted": name, "track_count": len(song.tracks)}


def _is_on(device):
    switch = next((p for p in device.parameters if p.name == DEVICE_ON), None)
    return None if switch is None else switch.value >= 0.5


def get_track_detail(ctx, params):
    song = ctx.song
    track_index = params["track_index"]
    track = get_track(song, track_index)
    return {
        "index": track_index,
        "name": track.name,
        "type": track_type(track),
        "mixer": mixer_summary(song, track, "track"),
        "devices": [
            {"index": i, "name": d.name, "class_name": d.class_name, "is_on": _is_on(d)}
            for i, d in enumerate(track.devices)
        ],
        "clips": [
            {
                "scene_index": scene_index,
                "name": slot.clip.name,
                "length": float(slot.clip.length),
                "is_midi": bool(slot.clip.is_midi_clip),
                "is_playing": bool(slot.clip.is_playing),
            }
            for scene_index, slot in enumerate(track.clip_slots)
            if slot.has_clip
        ],
        # Track.arrangement_clips existe desde Live 11.0.
        "arrangement_clips": [
            {
                "name": clip.name,
                "start_time": float(clip.start_time),
                "end_time": float(clip.end_time),
            }
            for clip in getattr(track, "arrangement_clips", ())
        ],
    }


def rename_track(ctx, params):
    track = get_track(ctx.song, params["track_index"])
    track.name = params["name"]
    return {"track_index": params["track_index"], "name": track.name}


def set_track_color(ctx, params):
    track = get_track(ctx.song, params["track_index"])
    # Live ajusta el color al más cercano de su paleta: se devuelve el que quedó.
    track.color = int(params["color"][1:], 16)
    return {"track_index": params["track_index"], "color": color_hex(track)}


COMMANDS = (
    Command("create_midi_track", create_midi_track, undoable=True),
    Command("create_audio_track", create_audio_track, undoable=True),
    Command("create_return_track", create_return_track, undoable=True),
    Command("delete_track", delete_track, undoable=True),
    Command("get_track", get_track_detail, undoable=False),
    Command("rename_track", rename_track, undoable=True),
    Command("set_track_color", set_track_color, undoable=True),
)
