from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from .lookup import get_clip, get_clip_slot, get_track

DEFAULT_VELOCITY = 100.0


def create_midi_clip(ctx, params):
    track_index = params["track_index"]
    scene_index = params["scene_index"]
    track = get_track(ctx.song, track_index)
    if not track.has_midi_input:
        raise ProtocolError(BAD_REQUEST, f"track {track_index} is not a MIDI track")
    slot = get_clip_slot(track, track_index, scene_index)
    if slot.has_clip:
        raise ProtocolError(
            BAD_REQUEST, f"track {track_index}, scene {scene_index} already has a clip"
        )
    slot.create_clip(float(params["length"]))
    clip = slot.clip
    if "name" in params:
        clip.name = params["name"]
    return {
        "track_index": track_index,
        "scene_index": scene_index,
        "length": clip.length,
        "name": clip.name,
    }


def add_notes(ctx, params):
    clip = get_clip(ctx.song, params["track_index"], params["scene_index"])
    if not clip.is_midi_clip:
        raise ProtocolError(BAD_REQUEST, "the clip is not a MIDI clip")
    if not hasattr(clip, "add_new_notes"):
        raise ProtocolError(UNSUPPORTED, "adding notes requires the extended note API (Live 11+)")
    # TODO(verify-lom): confirmar los kwargs de MidiNoteSpecification en Live 11 y 12.
    make_note = ctx.live.Clip.MidiNoteSpecification
    specs = tuple(
        make_note(
            pitch=note["pitch"],
            start_time=float(note["start_time"]),
            duration=float(note["duration"]),
            velocity=float(note.get("velocity", DEFAULT_VELOCITY)),
            mute=note.get("mute", False),
        )
        for note in params["notes"]
    )
    clip.add_new_notes(specs)
    return {"added": len(specs)}


COMMANDS = (
    Command("create_midi_clip", create_midi_clip, mutating=True),
    Command("add_notes", add_notes, mutating=True),
)
