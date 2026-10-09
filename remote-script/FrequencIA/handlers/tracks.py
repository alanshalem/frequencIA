from ..dispatcher import Command
from ..protocol import NOT_FOUND, ProtocolError


def create_midi_track(ctx, params):
    song = ctx.song
    index = params.get("index", -1)
    count = len(song.tracks)
    if index > count:
        raise ProtocolError(NOT_FOUND, f"index must be -1 or 0..{count}, got {index}")
    # TODO(verify-lom): confirmar que create_midi_track(-1) agrega al final en Live 11 y 12.
    song.create_midi_track(index)
    track_index = count if index == -1 else index
    track = song.tracks[track_index]
    if "name" in params:
        track.name = params["name"]
    return {"track_index": track_index, "name": track.name}


COMMANDS = (Command("create_midi_track", create_midi_track, undoable=True),)
