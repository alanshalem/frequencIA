from ..dispatcher import Command
from ..protocol import NOT_FOUND, ProtocolError
from .lookup import color_hex, get_track


def create_midi_track(ctx, params):
    song = ctx.song
    index = params.get("index", -1)
    count = len(song.tracks)
    if index > count:
        raise ProtocolError(NOT_FOUND, f"index must be -1 or 0..{count}, got {index}")
    # -1 agrega al final: verificado en Live 12.4.1. TODO(verify-lom): confirmar en Live 11.
    song.create_midi_track(index)
    track_index = count if index == -1 else index
    track = song.tracks[track_index]
    if "name" in params:
        track.name = params["name"]
    return {"track_index": track_index, "name": track.name}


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
    Command("rename_track", rename_track, undoable=True),
    Command("set_track_color", set_track_color, undoable=True),
)
