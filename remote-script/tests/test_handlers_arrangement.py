from FrequencIA import protocol
from tests.fakes import NATIVE_DEVICES, FakeDevice, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher

NOTE = {"pitch": 36, "start_time": 0, "duration": 0.5}


def _setup(*kinds):
    song = FakeSong(tracks=[FakeTrack(f"T{i}", kind=kind) for i, kind in enumerate(kinds)])
    return song, make_dispatcher(song=song)


def test_create_arrangement_clip_with_notes_in_one_undo_step():
    song, dispatcher = _setup("midi")
    result = call_ok(
        dispatcher,
        "create_arrangement_clip",
        {"track_index": 0, "time": 16, "length": 8, "name": "Beat", "notes": [NOTE]},
    )
    assert result == {
        "track_index": 0,
        "arrangement_index": 0,
        "start_time": 16.0,
        "end_time": 24.0,
        "name": "Beat",
        "notes_added": 1,
    }
    assert song.undo_log == ["begin", "end"]
    call_ok(dispatcher, "undo")
    assert song.tracks[0].arrangement_clips == []


def test_create_arrangement_clip_never_overwrites_and_needs_a_midi_track():
    _, dispatcher = _setup("midi", "audio")
    call_ok(dispatcher, "create_arrangement_clip", {"track_index": 0, "time": 0, "length": 16})
    error = call_error(
        dispatcher, "create_arrangement_clip", {"track_index": 0, "time": 8, "length": 4}
    )
    assert error["code"] == protocol.BAD_REQUEST
    assert "overlaps arrangement clip 0" in error["message"]
    # Justo al final del anterior no se superpone.
    call_ok(dispatcher, "create_arrangement_clip", {"track_index": 0, "time": 16, "length": 4})
    error = call_error(
        dispatcher, "create_arrangement_clip", {"track_index": 1, "time": 0, "length": 4}
    )
    assert "not a MIDI track" in error["message"]


def test_arrangement_clips_are_addressed_by_index_in_clip_commands():
    song, dispatcher = _setup("midi")
    song.tracks[0].devices = [FakeDevice("Operator", "Operator", NATIVE_DEVICES["Operator"]())]
    call_ok(
        dispatcher,
        "create_arrangement_clip",
        {"track_index": 0, "time": 32, "length": 4, "notes": [NOTE]},
    )
    ref = {"track_index": 0, "arrangement_index": 0}
    assert len(call_ok(dispatcher, "get_clip_notes", ref)["notes"]) == 1
    detail = call_ok(dispatcher, "get_clip", ref)
    assert (detail["scene_index"], detail["arrangement_index"], detail["note_count"]) == (
        None,
        0,
        1,
    )
    call_ok(dispatcher, "add_notes", {**ref, "notes": [{**NOTE, "start_time": 1}]})
    call_ok(dispatcher, "replace_notes", {**ref, "notes": []})
    call_ok(dispatcher, "set_clip_loop", {**ref, "loop_end": 2})
    written = call_ok(
        dispatcher,
        "set_clip_envelope",
        {
            **ref,
            "parameter": {"device_index": 0, "parameter_index": 1},
            "points": [{"time": 0, "value": 0.5}],
        },
    )
    assert written["parameter"] == "Filter Freq"
    both = call_error(dispatcher, "get_clip", {**ref, "scene_index": 0})
    assert "exactly one of scene_index or arrangement_index" in both["message"]
    missing = call_error(dispatcher, "get_clip", {"track_index": 0, "arrangement_index": 5})
    assert missing["code"] == protocol.NOT_FOUND


def test_copy_an_arrangement_clip_elsewhere_and_delete_the_original():
    song, dispatcher = _setup("midi")
    call_ok(
        dispatcher,
        "create_arrangement_clip",
        {"track_index": 0, "time": 0, "length": 4, "notes": [NOTE]},
    )
    call_ok(
        dispatcher,
        "duplicate_clip_to_arrangement",
        {"track_index": 0, "arrangement_index": 0, "time": 16},
    )
    assert call_ok(
        dispatcher, "delete_arrangement_clip", {"track_index": 0, "arrangement_index": 0}
    ) == {
        "deleted": "",
        "start_time": 0.0,
        "end_time": 4.0,
    }
    clips = song.tracks[0].arrangement_clips
    assert [(clip.start_time, len(clip.notes)) for clip in clips] == [(16.0, 1)]
    call_ok(dispatcher, "undo")
    assert len(song.tracks[0].arrangement_clips) == 2


def test_get_arrangement_lists_clips_loop_and_view():
    song, dispatcher = _setup("midi", "midi")
    call_ok(
        dispatcher,
        "create_arrangement_clip",
        {"track_index": 1, "time": 0, "length": 64, "name": "Pad"},
    )
    result = call_ok(dispatcher, "get_arrangement")
    assert result["tracks"] == [
        {"track_index": 0, "name": "T0", "clips": []},
        {
            "track_index": 1,
            "name": "T1",
            "clips": [
                {
                    "arrangement_index": 0,
                    "name": "Pad",
                    "start_time": 0.0,
                    "end_time": 64.0,
                    "is_midi": True,
                    "muted": False,
                }
            ],
        },
    ]
    assert result["song_length"] == 68.0
    assert result["view"] == "session"


def test_set_arrangement_switches_view_moves_and_loops_without_undo_steps():
    song, dispatcher = _setup("midi")
    result = call_ok(
        dispatcher,
        "set_arrangement",
        {
            "view": "arrangement",
            "time": 64,
            "loop_enabled": True,
            "loop_start": 64,
            "loop_length": 32,
        },
    )
    assert result == {
        "view": "arrangement",
        "current_time": 64.0,
        "loop": {"enabled": True, "start": 64.0, "length": 32.0},
    }
    # Live todavía no aplicó loop ni posición: el resultado informa lo pedido.
    assert (song.loop, song.current_song_time) == (False, 0.0)
    song.tick()
    assert (song.loop, song.current_song_time) == (True, 64.0)
    call_ok(dispatcher, "set_arrangement", {"back_to_arrangement": True})
    assert song.back_to_arranger is False
    assert song.undo_log == []


def test_live_without_the_arrangement_api_is_unsupported(monkeypatch):
    song, dispatcher = _setup("midi")
    monkeypatch.delattr(FakeTrack, "create_midi_clip")
    monkeypatch.delattr(FakeTrack, "delete_clip")
    error = call_error(
        dispatcher, "create_arrangement_clip", {"track_index": 0, "time": 0, "length": 4}
    )
    assert error["code"] == protocol.UNSUPPORTED
    song.tracks[0].arrangement_clips.append(song.tracks[0].clip_slots[0])
    error = call_error(
        dispatcher, "delete_arrangement_clip", {"track_index": 0, "arrangement_index": 0}
    )
    assert error["code"] == protocol.UNSUPPORTED
