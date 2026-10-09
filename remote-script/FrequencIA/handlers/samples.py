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


def _check_file(path):
    if not os.path.isabs(path) or not os.path.isfile(path):
        raise ProtocolError(BAD_REQUEST, f"file not found (pass an absolute path): {path}")


def load_sample(ctx, params):
    track_index = params["track_index"]
    path = params["file_path"]
    _check_file(path)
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


def build_drum_rack(ctx, params):
    track_index = params["track_index"]
    pads = params["pads"]
    for pad in pads:
        _check_file(pad["file_path"])
    notes = [pad["note"] for pad in pads]
    if len(set(notes)) != len(notes):
        raise ProtocolError(BAD_REQUEST, "each pad needs its own note")
    track = get_track(ctx.song, track_index)
    if not track.has_midi_input:
        raise ProtocolError(BAD_REQUEST, f"track {track_index} is not a MIDI track")
    # Se chequea antes de tocar el set: Live no deshace la mitad de un comando que falla.
    if "drum_rack_chains" not in ctx.capabilities or not hasattr(track, "insert_device"):
        raise ProtocolError(UNSUPPORTED, "building a Drum Rack from samples needs Live 12.3")
    position = len(list(track.devices))
    track.insert_device("Drum Rack", position)
    rack = list(track.devices)[position]
    built = []
    try:
        for pad in pads:
            # RackDevice.insert_chain, DrumChain.in_note y Chain.insert_device: Live 12.3+.
            # TODO(verify-lom): que el chain nuevo de un Drum Rack acepte in_note y Simpler.
            rack.insert_chain()
            chain = list(rack.chains)[-1]
            chain.in_note = pad["note"]
            if "name" in pad:
                chain.name = pad["name"]
            if "choke_group" in pad:
                chain.choke_group = pad["choke_group"]
            chain.insert_device("Simpler")
            simpler = list(chain.devices)[0]
            simpler.replace_sample(pad["file_path"])
            if hasattr(simpler, "playback_mode"):
                simpler.playback_mode = _ONE_SHOT
            built.append(
                {
                    "note": pad["note"],
                    "name": chain.name,
                    "sample": os.path.basename(pad["file_path"]),
                }
            )
    except ProtocolError:
        raise
    except Exception as error:
        raise ProtocolError(
            BAD_REQUEST, f"Live could not build pad {len(built) + 1}: {error}"
        ) from None
    return {
        "track_index": track_index,
        "device_index": position,
        "pads": built,
        # Un paso por el comando y uno por cada sample cargado (Live los registra aparte).
        "undo_steps": 1 + len(built),
    }


COMMANDS = (
    Command("load_sample", load_sample, undoable=True),
    Command("build_drum_rack", build_drum_rack, undoable=True),
)
