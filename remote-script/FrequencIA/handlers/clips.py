import os

from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from . import arrangement_envelopes as memory
from .lookup import get_clip_ref, get_clip_slot, get_track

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
    notes_added = add_note_specs(ctx, clip, params["notes"]) if "notes" in params else 0
    return {
        "track_index": track_index,
        "scene_index": scene_index,
        "length": clip.length,
        "name": clip.name,
        "notes_added": notes_added,
    }


def _get_midi_clip(ctx, params, required_api):
    clip = get_clip_ref(ctx.song, params)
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


def add_note_specs(ctx, clip, notes):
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
    return {"added": add_note_specs(ctx, clip, params["notes"])}


def replace_notes(ctx, params):
    clip = _get_midi_clip(ctx, params, "remove_notes_extended")
    removed = len(clip.get_notes_extended(0, _ALL_PITCHES, 0.0, _ALL_TIME))
    clip.remove_notes_extended(0, _ALL_PITCHES, 0.0, _ALL_TIME)
    added = add_note_specs(ctx, clip, params["notes"]) if params["notes"] else 0
    return {"removed": removed, "added": added}


def get_clip_detail(ctx, params):
    clip = get_clip_ref(ctx.song, params)
    is_midi = bool(clip.is_midi_clip)
    note_count = None
    if is_midi and hasattr(clip, "get_notes_extended"):
        note_count = len(clip.get_notes_extended(0, _ALL_PITCHES, 0.0, _ALL_TIME))
    return {
        "track_index": params["track_index"],
        "scene_index": params.get("scene_index"),
        "arrangement_index": params.get("arrangement_index"),
        "name": clip.name,
        "length": float(clip.length),
        "is_midi": is_midi,
        "looping": bool(clip.looping),
        "loop_start": float(clip.loop_start),
        "loop_end": float(clip.loop_end),
        "start_marker": float(clip.start_marker),
        "end_marker": float(clip.end_marker),
        "is_playing": bool(clip.is_playing),
        "note_count": note_count,
    }


def set_clip_loop(ctx, params):
    clip = get_clip_ref(ctx.song, params)
    if not any(key in params for key in ("looping", "loop_start", "loop_end")):
        raise ProtocolError(BAD_REQUEST, "nothing to change: pass looping, loop_start or loop_end")
    start = float(params.get("loop_start", clip.loop_start))
    end = float(params.get("loop_end", clip.loop_end))
    if start >= end:
        raise ProtocolError(BAD_REQUEST, f"loop_start ({start}) must be before loop_end ({end})")
    try:
        if "looping" in params:
            clip.looping = params["looping"]
        # Live rechaza un loop_start detrás del loop_end actual: el orden depende del cambio.
        if start >= clip.loop_end:
            clip.loop_end = end
            clip.loop_start = start
        else:
            clip.loop_start = start
            clip.loop_end = end
    except Exception as error:
        raise ProtocolError(BAD_REQUEST, f"Live rejected the loop change: {error}") from None
    return {
        "looping": bool(clip.looping),
        "loop_start": float(clip.loop_start),
        "loop_end": float(clip.loop_end),
        "length": float(clip.length),
    }


def fire_clip(ctx, params):
    track_index, scene_index = params["track_index"], params["scene_index"]
    slot = get_clip_slot(get_track(ctx.song, track_index), track_index, scene_index)
    if not slot.has_clip:
        raise ProtocolError(BAD_REQUEST, f"no clip in track {track_index}, scene {scene_index}")
    slot.fire()
    return {"track_index": track_index, "scene_index": scene_index}


def stop_clip(ctx, params):
    get_track(ctx.song, params["track_index"]).stop_all_clips()
    return {"track_index": params["track_index"]}


def duplicate_clip_to_arrangement(ctx, params):
    track_index = params["track_index"]
    track = get_track(ctx.song, track_index)
    clip = get_clip_ref(ctx.song, params)
    if not hasattr(track, "duplicate_clip_to_arrangement"):
        raise ProtocolError(UNSUPPORTED, "this Live version cannot copy clips to the Arrangement")
    time = float(params["time"])
    # Track.duplicate_clip_to_arrangement(clip, tiempo) devuelve el clip nuevo (así lo usan
    # los scripts de Push en Live 12).
    created = track.duplicate_clip_to_arrangement(clip, time)
    if created is not None:
        # La copia lleva las envolventes del original (verificado en 12.4.1) pero Live no deja
        # leerlas en el Arrangement: se recuerdan.
        known = (
            memory.read_envelopes(track, clip) if "scene_index" in params else memory.recall(clip)
        )
        if known is not None:
            memory.remember(created, known)
    start = float(getattr(created, "start_time", time))
    end = float(getattr(created, "end_time", time + clip.length))
    return {"track_index": track_index, "start_time": start, "end_time": end}


def create_audio_clip(ctx, params):
    track_index = params["track_index"]
    path = params["file_path"]
    if not os.path.isabs(path) or not os.path.isfile(path):
        raise ProtocolError(BAD_REQUEST, f"file not found (pass an absolute path): {path}")
    track = get_track(ctx.song, track_index)
    if not track.has_audio_input or track.is_foldable:
        raise ProtocolError(BAD_REQUEST, f"track {track_index} is not an audio track")
    in_session = "scene_index" in params
    if in_session == ("time" in params):
        raise ProtocolError(BAD_REQUEST, "pass exactly one of scene_index or time")
    try:
        if in_session:
            slot = get_clip_slot(track, track_index, params["scene_index"])
            if slot.has_clip:
                raise ProtocolError(
                    BAD_REQUEST,
                    f"track {track_index}, scene {params['scene_index']} already has a clip",
                )
            if not hasattr(slot, "create_audio_clip"):
                raise ProtocolError(UNSUPPORTED, "creating audio clips from files needs Live 12")
            slot.create_audio_clip(path)
            clip = slot.clip
        else:
            if not hasattr(track, "create_audio_clip"):
                raise ProtocolError(UNSUPPORTED, "creating audio clips from files needs Live 12")
            time = float(params["time"])
            clip = track.create_audio_clip(path, time)
            # TODO(verify-lom): la doc no dice si devuelve el clip; si no, se busca por posición.
            if clip is None:
                clip = next(c for c in track.arrangement_clips if abs(c.start_time - time) < 1e-6)
    except ProtocolError:
        raise
    except Exception as error:
        raise ProtocolError(BAD_REQUEST, f"Live could not load the file: {error}") from None
    return {"track_index": track_index, "name": clip.name, "length": float(clip.length)}


COMMANDS = (
    Command("create_midi_clip", create_midi_clip, undoable=True),
    Command("add_notes", add_notes, undoable=True),
    Command("get_clip_notes", get_clip_notes, undoable=False),
    Command("replace_notes", replace_notes, undoable=True),
    Command("get_clip", get_clip_detail, undoable=False),
    Command("set_clip_loop", set_clip_loop, undoable=True),
    Command("duplicate_clip_to_arrangement", duplicate_clip_to_arrangement, undoable=True),
    Command("create_audio_clip", create_audio_clip, undoable=True),
    Command("fire_clip", fire_clip, undoable=False),
    Command("stop_clip", stop_clip, undoable=False),
)
