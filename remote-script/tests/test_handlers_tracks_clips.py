import pytest

from FrequencIA import protocol
from tests.fakes import FakeLegacyClip, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def _song(*kinds):
    return FakeSong(tracks=[FakeTrack(f"T{i}", kind=k) for i, k in enumerate(kinds)])


# --- create_midi_track ---------------------------------------------------------------


def test_create_midi_track_appends_by_default():
    song = _song("audio", "audio")
    result = call_ok(make_dispatcher(song=song), "create_midi_track", {"name": "Bass"})
    assert result == {"track_index": 2, "name": "Bass"}
    assert song.tracks[2].name == "Bass"
    assert song.undo_log == ["begin", "end"]


def test_create_midi_track_inserts_at_index_and_keeps_default_name():
    song = _song("audio", "audio")
    result = call_ok(make_dispatcher(song=song), "create_midi_track", {"index": 0})
    assert result == {"track_index": 0, "name": "MIDI"}
    assert song.tracks[0].has_midi_input


def test_create_midi_track_index_past_end_is_not_found():
    error = call_error(make_dispatcher(song=_song("audio")), "create_midi_track", {"index": 5})
    assert error["code"] == protocol.NOT_FOUND
    assert "0..1" in error["message"]


# --- create_midi_clip ----------------------------------------------------------------


def test_create_midi_clip_creates_named_clip():
    song = _song("midi")
    params = {"track_index": 0, "scene_index": 1, "length": 8, "name": "Hook"}
    result = call_ok(make_dispatcher(song=song), "create_midi_clip", params)
    assert result == {
        "track_index": 0,
        "scene_index": 1,
        "length": 8.0,
        "name": "Hook",
        "notes_added": 0,
    }
    assert song.tracks[0].clip_slots[1].clip.name == "Hook"


@pytest.mark.parametrize(
    ("params", "code", "fragment"),
    [
        ({"track_index": 3, "scene_index": 0, "length": 4}, protocol.NOT_FOUND, "track 3"),
        ({"track_index": 0, "scene_index": 99, "length": 4}, protocol.NOT_FOUND, "scene 99"),
        ({"track_index": 1, "scene_index": 0, "length": 4}, protocol.BAD_REQUEST, "not a MIDI"),
    ],
)
def test_create_midi_clip_errors(params, code, fragment):
    error = call_error(make_dispatcher(song=_song("midi", "audio")), "create_midi_clip", params)
    assert error["code"] == code
    assert fragment in error["message"]


def test_create_midi_clip_on_occupied_slot_is_bad_request():
    song = _song("midi")
    dispatcher = make_dispatcher(song=song)
    params = {"track_index": 0, "scene_index": 0, "length": 4}
    call_ok(dispatcher, "create_midi_clip", params)
    error = call_error(dispatcher, "create_midi_clip", params)
    assert error["code"] == protocol.BAD_REQUEST
    assert "already has a clip" in error["message"]


# --- add_notes -----------------------------------------------------------------------


def _song_with_clip():
    song = _song("midi")
    song.tracks[0].clip_slots[0].create_clip(4)
    return song


def test_add_notes_applies_defaults_and_uses_note_specs():
    song = _song_with_clip()
    notes = [
        {"pitch": 36, "start_time": 0, "duration": 0.25},
        {"pitch": 38, "start_time": 1, "duration": 0.25, "velocity": 90, "mute": True},
    ]
    result = call_ok(
        make_dispatcher(song=song),
        "add_notes",
        {"track_index": 0, "scene_index": 0, "notes": notes},
    )
    assert result == {"added": 2}
    stored = song.tracks[0].clip_slots[0].clip.notes
    assert [(n.pitch, n.start_time, n.duration, n.velocity, n.mute) for n in stored] == [
        (36, 0.0, 0.25, 100.0, False),
        (38, 1.0, 0.25, 90.0, True),
    ]
    assert song.undo_log == ["begin", "end"]


def test_add_notes_to_empty_slot_is_not_found():
    params = {
        "track_index": 0,
        "scene_index": 0,
        "notes": [{"pitch": 1, "start_time": 0, "duration": 1}],
    }
    error = call_error(make_dispatcher(song=_song("midi")), "add_notes", params)
    assert error["code"] == protocol.NOT_FOUND
    assert "no clip" in error["message"]


def test_add_notes_without_extended_api_is_unsupported():
    song = _song("midi")
    song.tracks[0].clip_slots[0].clip = FakeLegacyClip(4)
    params = {
        "track_index": 0,
        "scene_index": 0,
        "notes": [{"pitch": 1, "start_time": 0, "duration": 1}],
    }
    error = call_error(make_dispatcher(song=song), "add_notes", params)
    assert error["code"] == protocol.UNSUPPORTED


# --- get_clip_notes ------------------------------------------------------------------


def test_get_clip_notes_returns_notes_sorted_by_time_and_pitch():
    song = _song_with_clip()
    dispatcher = make_dispatcher(song=song)
    notes = [
        {"pitch": 42, "start_time": 1, "duration": 0.25, "velocity": 70, "mute": True},
        {"pitch": 38, "start_time": 0, "duration": 0.5},
        {"pitch": 36, "start_time": 0, "duration": 0.5, "velocity": 127},
    ]
    call_ok(dispatcher, "add_notes", {"track_index": 0, "scene_index": 0, "notes": notes})

    result = call_ok(dispatcher, "get_clip_notes", {"track_index": 0, "scene_index": 0})

    assert result == {
        "length": 4.0,
        "notes": [
            {"pitch": 36, "start_time": 0.0, "duration": 0.5, "velocity": 127.0, "mute": False},
            {"pitch": 38, "start_time": 0.0, "duration": 0.5, "velocity": 100.0, "mute": False},
            {"pitch": 42, "start_time": 1.0, "duration": 0.25, "velocity": 70.0, "mute": True},
        ],
    }


def test_get_clip_notes_does_not_open_undo_step():
    song = _song_with_clip()
    call_ok(make_dispatcher(song=song), "get_clip_notes", {"track_index": 0, "scene_index": 0})
    assert song.undo_log == []


def test_get_clip_notes_without_extended_api_is_unsupported():
    song = _song("midi")
    song.tracks[0].clip_slots[0].clip = FakeLegacyClip(4)
    params = {"track_index": 0, "scene_index": 0}
    error = call_error(make_dispatcher(song=song), "get_clip_notes", params)
    assert error["code"] == protocol.UNSUPPORTED


# --- undo ----------------------------------------------------------------------------


def test_undo_reverts_the_last_command_as_a_whole():
    song = _song("audio")
    dispatcher = make_dispatcher(song=song)
    call_ok(dispatcher, "create_midi_track", {"name": "Bass"})
    assert [t.name for t in song.tracks] == ["T0", "Bass"]

    assert call_ok(dispatcher, "undo") == {"undone": True}
    assert [t.name for t in song.tracks] == ["T0"]


def test_undo_with_nothing_to_undo_reports_false():
    song = FakeSong()
    assert call_ok(make_dispatcher(song=song), "undo") == {"undone": False}


def test_undo_itself_is_not_wrapped_in_an_undo_step():
    song = FakeSong()
    dispatcher = make_dispatcher(song=song)
    call_ok(dispatcher, "set_tempo", {"tempo": 90})
    call_ok(dispatcher, "undo")
    assert song.undo_log == ["begin", "end", "undo"]
    assert song.tempo == 120.0


def test_create_midi_clip_with_notes_is_a_single_undo_step():
    song = _song("midi")
    dispatcher = make_dispatcher(song=song)
    notes = [
        {"pitch": 36, "start_time": 0, "duration": 0.25},
        {"pitch": 42, "start_time": 0.5, "duration": 0.25},
    ]
    params = {"track_index": 0, "scene_index": 0, "length": 4, "notes": notes}
    result = call_ok(dispatcher, "create_midi_clip", params)
    assert result["notes_added"] == 2
    assert len(song.tracks[0].clip_slots[0].clip.notes) == 2
    assert song.undo_log == ["begin", "end"]

    call_ok(dispatcher, "undo")
    assert not song.tracks[0].clip_slots[0].has_clip
