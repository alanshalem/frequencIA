import os

from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from .lookup import get_track

SIMPLER_CLASS = "OriginalSimpler"
_ONE_SHOT = 1
_CLASSIC = 0
# Live registra la carga del sample como un paso de undo propio, fuera del paso del comando
# (verificado en Live 12.4.1): un Ctrl+Z no cambia nada visible y el segundo la deshace.
UNDO_STEPS = 2


def _simpler(track):
    """El primer Simpler del track; si no hay, inserta uno al final (Live 12)."""
    for index, device in enumerate(track.devices):
        if device.class_name == SIMPLER_CLASS:
            return index, device
    if not hasattr(track, "insert_device"):
        raise ProtocolError(UNSUPPORTED, "loading samples into a new Simpler needs Live 12")
    position = len(list(track.devices))
    track.insert_device("Simpler", position)
    return position, list(track.devices)[position]


def load_sample(ctx, params):
    track_index = params["track_index"]
    path = params["file_path"]
    if not os.path.isabs(path) or not os.path.isfile(path):
        raise ProtocolError(BAD_REQUEST, f"file not found (pass an absolute path): {path}")
    track = get_track(ctx.song, track_index)
    if not track.has_midi_input:
        raise ProtocolError(BAD_REQUEST, f"track {track_index} is not a MIDI track")
    device_index, simpler = _simpler(track)
    if not hasattr(simpler, "replace_sample"):
        raise ProtocolError(UNSUPPORTED, "this Live version cannot load files into Simpler")
    try:
        # SimplerDevice.replace_sample(ruta absoluta): también con un Simpler recién insertado
        # (verificado en Live 12.4.1).
        simpler.replace_sample(path)
    except Exception as error:
        raise ProtocolError(BAD_REQUEST, f"Live could not load the file: {error}") from None
    if "one_shot" in params and hasattr(simpler, "playback_mode"):
        simpler.playback_mode = _ONE_SHOT if params["one_shot"] else _CLASSIC
    return {
        "track_index": track_index,
        "device_index": device_index,
        "sample": os.path.basename(path),
        "undo_steps": UNDO_STEPS,
    }


COMMANDS = (Command("load_sample", load_sample, undoable=True),)
