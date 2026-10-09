from .. import protocol
from ..dispatcher import Command
from ..version import SCRIPT_VERSION
from .lookup import index_of, same_live_object


def hello(ctx, params):
    # El token (si viene) ya lo verificó el servidor antes de despachar.
    app = ctx.app
    return {
        "live_version": {
            "major": app.get_major_version(),
            "minor": app.get_minor_version(),
            "bugfix": app.get_bugfix_version(),
        },
        "script_version": SCRIPT_VERSION,
        "protocol_version": protocol.PROTOCOL_VERSION,
        "capabilities": ctx.capabilities,
        "commands": ctx.command_names,
    }


def _color(track):
    return f"#{track.color & 0xFFFFFF:06X}"


def _devices(track):
    return [{"name": device.name, "class_name": device.class_name} for device in track.devices]


def _track_type(track):
    if track.is_foldable:
        return "group"
    return "midi" if track.has_midi_input else "audio"


def _group_index(track, tracks):
    if not getattr(track, "is_grouped", False):
        return None
    return index_of(tracks, track.group_track)


def _track_summary(index, track, tracks):
    return {
        "index": index,
        "name": track.name,
        "type": _track_type(track),
        "color": _color(track),
        "group_index": _group_index(track, tracks),
        "mute": bool(track.mute),
        "solo": bool(track.solo),
        "arm": bool(track.arm) if track.can_be_armed else None,
        "devices": _devices(track),
    }


def _return_summary(index, track):
    return {
        "index": index,
        "name": track.name,
        "color": _color(track),
        "mute": bool(track.mute),
        "solo": bool(track.solo),
        "devices": _devices(track),
    }


def _selected_track(song, tracks, return_tracks):
    selected = song.view.selected_track
    if selected is None:
        return None
    index = index_of(tracks, selected)
    if index is not None:
        return {"kind": "track", "index": index}
    index = index_of(return_tracks, selected)
    if index is not None:
        return {"kind": "return", "index": index}
    if same_live_object(selected, song.master_track):
        return {"kind": "master", "index": None}
    return None


def get_session_info(ctx, params):
    song = ctx.song
    tracks = list(song.tracks)
    return_tracks = list(song.return_tracks)
    return {
        "tempo": song.tempo,
        "time_signature": {
            "numerator": song.signature_numerator,
            "denominator": song.signature_denominator,
        },
        "is_playing": bool(song.is_playing),
        "tracks": [_track_summary(i, t, tracks) for i, t in enumerate(tracks)],
        "return_tracks": [_return_summary(i, t) for i, t in enumerate(return_tracks)],
        "scenes": [{"index": i, "name": scene.name} for i, scene in enumerate(song.scenes)],
        "selected_track": _selected_track(song, tracks, return_tracks),
    }


def set_tempo(ctx, params):
    song = ctx.song
    song.tempo = params["tempo"]
    return {"tempo": song.tempo}


def undo(ctx, params):
    song = ctx.song
    if not song.can_undo:
        return {"undone": False}
    song.undo()
    return {"undone": True}


COMMANDS = (
    Command("hello", hello, undoable=False),
    Command("get_session_info", get_session_info, undoable=False),
    Command("set_tempo", set_tempo, undoable=True),
    # undo modifica el set, pero no puede envolverse en su propio paso de undo.
    Command("undo", undo, undoable=False),
)
