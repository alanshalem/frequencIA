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
    if "notes" in params and not hasattr(ctx.live.Clip.Clip, "add_new_notes"):
        raise ProtocolError(UNSUPPORTED, "adding notes requires the extended note API (Live 11+)")
    slot.create_clip(float(params["length"]))
    clip = slot.clip
    if "name" in params:
        clip.name = params["name"]
    # Mismo comando = mismo paso de undo: un Ctrl+Z quita clip y notas juntos.
    notes_added = _add_note_specs(ctx, clip, params["notes"]) if "notes" in params else 0
    return {
        "track_index": track_index,
        "scene_index": scene_index,
        "length": clip.length,
        "name": clip.name,
        "notes_added": notes_added,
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
    # (from_pitch, pitch_span, from_time, time_span): verificado en Live 12.4.1 con live:check.
    # TODO(verify-lom): confirmar en Live 11.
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


def _add_note_specs(ctx, clip, notes):
    make_note = ctx.live.Clip.MidiNoteSpecification
    specs = tuple(
        make_note(
            pitch=note["pitch"],
            start_time=float(note["start_time"]),
            duration=float(note["duration"]),
            velocity=float(note.get("velocity", DEFAULT_VELOCITY)),
            mute=note.get("mute", False),
        )
        for note in notes
    )
    clip.add_new_notes(specs)
    return len(specs)


def add_notes(ctx, params):
    clip = _get_midi_clip(ctx, params, "add_new_notes")
    return {"added": _add_note_specs(ctx, clip, params["notes"])}


COMMANDS = (
    Command("create_midi_clip", create_midi_clip, undoable=True),
    Command("add_notes", add_notes, undoable=True),
    Command("get_clip_notes", get_clip_notes, undoable=False),
)
