from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from .lookup import get_clip, get_clip_slot, get_track

DEFAULT_VELOCITY = 100.0
# Rango que cubre cualquier nota del clip al leer con get_notes_extended.
_ALL_PITCHES = 128
_ALL_TIME = 1000000.0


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


def _get_midi_clip(ctx, params, required_api):
    clip = get_clip(ctx.song, params["track_index"], params["scene_index"])
    if not clip.is_midi_clip:
        raise ProtocolError(BAD_REQUEST, "the clip is not a MIDI clip")
    if not hasattr(clip, required_api):
        raise ProtocolError(UNSUPPORTED, "this requires the extended note API (Live 11+)")
    return clip


def get_clip_notes(ctx, params):
    clip = _get_midi_clip(ctx, params, "get_notes_extended")
    # TODO(verify-lom): orden de argumentos (from_pitch, pitch_span, from_time, time_span).
    notes = clip.get_notes_extended(0, _ALL_PITCHES, 0.0, _ALL_TIME)
    summaries = [
        {
            "pitch": note.pitch,
            "start_time": note.start_time,
            "duration": note.duration,
            "velocity": note.velocity,
            "mute": bool(note.mute),
        }
        for note in notes
    ]
    summaries.sort(key=lambda note: (note["start_time"], note["pitch"]))
    return {"length": clip.length, "notes": summaries}


def add_notes(ctx, params):
    clip = _get_midi_clip(ctx, params, "add_new_notes")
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
    Command("create_midi_clip", create_midi_clip, undoable=True),
    Command("add_notes", add_notes, undoable=True),
    Command("get_clip_notes", get_clip_notes, undoable=False),
)
