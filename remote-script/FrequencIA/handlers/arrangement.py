"""Arrangement View: clips en la línea de tiempo, vista, posición y loop."""

from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from . import arrangement_envelopes as memory
from .clips import add_note_specs
from .lookup import arrangement_clips, get_arrangement_clip, get_track

_EPSILON = 1e-6
_VIEWS = {"Arranger": "arrangement", "Session": "session"}
_LIVE_VIEWS = {"arrangement": "Arranger", "session": "Session"}


def _clip_summary(index, clip):
    return {
        "arrangement_index": index,
        "name": clip.name,
        "start_time": float(clip.start_time),
        "end_time": float(clip.end_time),
        "is_midi": bool(clip.is_midi_clip),
        "muted": bool(getattr(clip, "muted", False)),
    }


def _loop(song):
    return {
        "enabled": bool(song.loop),
        "start": float(song.loop_start),
        "length": float(song.loop_length),
    }


def _view(ctx):
    view = getattr(ctx.app, "view", None)
    return _VIEWS.get(getattr(view, "focused_document_view", None))


def create_arrangement_clip(ctx, params):
    track_index = params["track_index"]
    track = get_track(ctx.song, track_index)
    if not track.has_midi_input:
        raise ProtocolError(BAD_REQUEST, f"track {track_index} is not a MIDI track")
    # Track.create_midi_clip(inicio, largo) crea el clip en el Arrangement (Live 12).
    if not hasattr(track, "create_midi_clip"):
        raise ProtocolError(UNSUPPORTED, "creating clips in the Arrangement needs Live 12")
    start = float(params["time"])
    end = start + float(params["length"])
    # No se pisa nada: Live recortaría el clip que ya está ahí.
    for index, clip in enumerate(arrangement_clips(track)):
        if clip.start_time < end - _EPSILON and clip.end_time > start + _EPSILON:
            raise ProtocolError(
                BAD_REQUEST,
                f"overlaps arrangement clip {index} '{clip.name}' (beats {clip.start_time:g}-"
                f"{clip.end_time:g}); delete it or choose another place",
            )
    if "notes" in params and not hasattr(ctx.live.Clip.Clip, "add_new_notes"):
        raise ProtocolError(UNSUPPORTED, "adding notes requires the extended note API (Live 11+)")
    track.create_midi_clip(start, float(params["length"]))
    # TODO(verify-lom): la doc no dice si devuelve el clip: se busca por posición.
    found = [
        (index, clip)
        for index, clip in enumerate(arrangement_clips(track))
        if abs(clip.start_time - start) < _EPSILON
    ]
    if not found:
        raise ProtocolError(BAD_REQUEST, "Live did not create the clip")
    index, clip = found[0]
    memory.remember(clip, [])
    if "name" in params:
        clip.name = params["name"]
    notes_added = add_note_specs(ctx, clip, params["notes"]) if "notes" in params else 0
    return {
        "track_index": track_index,
        "arrangement_index": index,
        "start_time": float(clip.start_time),
        "end_time": float(clip.end_time),
        "name": clip.name,
        "notes_added": notes_added,
    }


def get_arrangement(ctx, params):
    song = ctx.song
    tracks = []
    for track_index, track in enumerate(song.tracks):
        clips = getattr(track, "arrangement_clips", ())
        tracks.append(
            {
                "track_index": track_index,
                "name": track.name,
                "clips": [_clip_summary(i, clip) for i, clip in enumerate(clips)],
            }
        )
    return {
        "song_length": float(song.song_length),
        "current_time": float(song.current_song_time),
        "loop": _loop(song),
        "view": _view(ctx),
        "cue_points": [
            {"name": cue.name, "time": float(cue.time)} for cue in getattr(song, "cue_points", ())
        ],
        "tracks": tracks,
    }


def delete_arrangement_clip(ctx, params):
    track_index = params["track_index"]
    track = get_track(ctx.song, track_index)
    clip = get_arrangement_clip(track, track_index, params["arrangement_index"])
    if not hasattr(track, "delete_clip"):
        raise ProtocolError(UNSUPPORTED, "this Live version cannot delete clips")
    summary = {
        "deleted": clip.name,
        "start_time": float(clip.start_time),
        "end_time": float(clip.end_time),
    }
    memory.forget(clip)
    track.delete_clip(clip)
    return summary


def set_arrangement(ctx, params):
    song = ctx.song
    view = _view(ctx)
    if "view" in params:
        app_view = getattr(ctx.app, "view", None)
        if app_view is None or not hasattr(app_view, "show_view"):
            raise ProtocolError(UNSUPPORTED, "this Live version cannot switch views")
        app_view.show_view(_LIVE_VIEWS[params["view"]])
        view = params["view"]
    if "loop_start" in params:
        song.loop_start = float(params["loop_start"])
    if "loop_length" in params:
        song.loop_length = float(params["loop_length"])
    if "loop_enabled" in params:
        song.loop = params["loop_enabled"]
    if "time" in params:
        song.current_song_time = float(params["time"])
    if params.get("back_to_arrangement"):
        # back_to_arranger = 0: Live vuelve a reproducir el Arrangement en todos los tracks.
        song.back_to_arranger = False
    # Live 12.4.1 aplica `loop` y `current_song_time` en el tick siguiente (medido con
    # live:check): leerlos acá devuelve el valor viejo, así que se informa lo pedido.
    loop = _loop(song)
    if "loop_enabled" in params:
        loop["enabled"] = bool(params["loop_enabled"])
    current_time = float(params["time"]) if "time" in params else float(song.current_song_time)
    return {"view": view, "current_time": current_time, "loop": loop}


COMMANDS = (
    Command("create_arrangement_clip", create_arrangement_clip, undoable=True),
    Command("get_arrangement", get_arrangement, undoable=False),
    Command("delete_arrangement_clip", delete_arrangement_clip, undoable=True),
    # La vista, la posición y el loop no son cambios del set que valga la pena deshacer.
    Command("set_arrangement", set_arrangement, undoable=False),
)
