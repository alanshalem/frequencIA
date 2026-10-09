"""Búsqueda de objetos del LOM por índice, con errores claros (los lee el LLM)."""

from ..protocol import NOT_FOUND, ProtocolError


def get_track(song, track_index):
    tracks = song.tracks
    if not 0 <= track_index < len(tracks):
        raise ProtocolError(
            NOT_FOUND, f"track {track_index} does not exist (the set has {len(tracks)} tracks)"
        )
    return tracks[track_index]


def get_return_track(song, return_index):
    returns = song.return_tracks
    if not 0 <= return_index < len(returns):
        raise ProtocolError(
            NOT_FOUND,
            f"return track {return_index} does not exist (the set has {len(returns)} returns)",
        )
    return returns[return_index]


def get_scene(song, scene_index):
    scenes = song.scenes
    if not 0 <= scene_index < len(scenes):
        raise ProtocolError(
            NOT_FOUND, f"scene {scene_index} does not exist (the set has {len(scenes)} scenes)"
        )
    return scenes[scene_index]


def track_type(track):
    if track.is_foldable:
        return "group"
    return "midi" if track.has_midi_input else "audio"


def get_clip_slot(track, track_index, scene_index):
    slots = track.clip_slots
    if not 0 <= scene_index < len(slots):
        raise ProtocolError(
            NOT_FOUND,
            f"scene {scene_index} does not exist on track {track_index} "
            f"(there are {len(slots)} scenes)",
        )
    return slots[scene_index]


def get_clip(song, track_index, scene_index):
    slot = get_clip_slot(get_track(song, track_index), track_index, scene_index)
    if not slot.has_clip:
        raise ProtocolError(NOT_FOUND, f"no clip in track {track_index}, scene {scene_index}")
    return slot.clip


def same_live_object(a, b):
    """Los wrappers Python del LOM no son únicos: se compara por `_live_ptr` si existe."""
    if a is b:
        return True
    pointer = getattr(a, "_live_ptr", None)
    if pointer is not None and pointer == getattr(b, "_live_ptr", None):
        return True
    # TODO(verify-lom): confirmar que == compara objetos del LOM por identidad en Live 11/12.
    return a == b


def index_of(items, target):
    for index, item in enumerate(items):
        if same_live_object(item, target):
            return index
    return None


def color_hex(track):
    return f"#{track.color & 0xFFFFFF:06X}"


def get_device(track, track_index, device_index):
    devices = list(track.devices)
    if not 0 <= device_index < len(devices):
        raise ProtocolError(
            NOT_FOUND,
            f"device {device_index} does not exist on track {track_index} "
            f"(it has {len(devices)} devices)",
        )
    return devices[device_index]
