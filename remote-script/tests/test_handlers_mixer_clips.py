import pytest

from FrequencIA import protocol
from FrequencIA.handlers.automation import envelope_steps
from tests.fakes import NATIVE_DEVICES, FakeDevice, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def _setup(*kinds, returns=0):
    song = FakeSong(tracks=[FakeTrack(f"T{i}", kind=kind) for i, kind in enumerate(kinds)])
    dispatcher = make_dispatcher(song=song)
    for _ in range(returns):
        song.create_return_track()
    return song, dispatcher


def _with_clip(song, dispatcher, track_index=0, scene_index=0, length=16):
    call_ok(
        dispatcher,
        "create_midi_clip",
        {
            "track_index": track_index,
            "scene_index": scene_index,
            "length": length,
            "name": "Bass",
            "notes": [{"pitch": 45, "start_time": 0, "duration": 1}],
        },
    )
    return song.tracks[track_index].clip_slots[scene_index].clip


SLOT = {"track_index": 0, "scene_index": 0}


# --- song y escenas ------------------------------------------------------------------


def test_time_signature_is_one_undo_step():
    song, dispatcher = _setup("midi")
    assert call_ok(dispatcher, "set_time_signature", {"numerator": 6, "denominator": 8}) == {
        "numerator": 6,
        "denominator": 8,
    }
    call_ok(dispatcher, "undo")
    assert (song.signature_numerator, song.signature_denominator) == (4, 4)


def test_playback_and_launching_are_not_undo_steps():
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher)
    log = list(song.undo_log)
    assert call_ok(dispatcher, "set_playback", {"playing": True}) == {"playing": True}
    assert song.is_playing
    call_ok(dispatcher, "fire_clip", SLOT)
    call_ok(dispatcher, "stop_clip", {"track_index": 0})
    call_ok(dispatcher, "fire_scene", {"scene_index": 0})
    call_ok(dispatcher, "set_playback", {"playing": False})
    assert song.undo_log == log
    assert not song.is_playing


def test_fire_scene_launches_its_clips():
    song, dispatcher = _setup("midi")
    clip = _with_clip(song, dispatcher)
    call_ok(dispatcher, "fire_scene", {"scene_index": 0})
    assert clip.is_playing and song.is_playing
    assert call_error(dispatcher, "fire_scene", {"scene_index": 50})["code"] == protocol.NOT_FOUND


def test_fire_an_empty_slot_is_bad_request():
    _, dispatcher = _setup("midi")
    assert call_error(dispatcher, "fire_clip", SLOT)["code"] == protocol.BAD_REQUEST


def test_create_scene_at_the_end_or_at_an_index_with_a_name():
    song, dispatcher = _setup("midi")
    assert call_ok(dispatcher, "create_scene", {}) == {"scene_index": 8, "name": ""}
    assert call_ok(dispatcher, "create_scene", {"index": 0, "name": "Intro"}) == {
        "scene_index": 0,
        "name": "Intro",
    }
    assert len(song.tracks[0].clip_slots) == 10
    assert call_error(dispatcher, "create_scene", {"index": 99})["code"] == protocol.NOT_FOUND


# --- tracks --------------------------------------------------------------------------


def test_create_audio_and_return_tracks():
    song, dispatcher = _setup("midi")
    assert call_ok(dispatcher, "create_audio_track", {"name": "Vox"}) == {
        "track_index": 1,
        "name": "Vox",
    }
    assert song.tracks[1].has_audio_input
    result = call_ok(dispatcher, "create_return_track", {"name": "Reverb"})
    assert result == {"return_index": 0, "name": "Reverb"}
    assert len(song.tracks[0].mixer_device.sends) == 1


def test_delete_track_and_undo_brings_it_back():
    song, dispatcher = _setup("midi", "audio")
    assert call_ok(dispatcher, "delete_track", {"track_index": 0}) == {
        "deleted": "T0",
        "track_count": 1,
    }
    call_ok(dispatcher, "undo")
    assert [track.name for track in song.tracks] == ["T0", "T1"]


def test_delete_the_last_track_is_bad_request_with_live_reason():
    _, dispatcher = _setup("midi")
    error = call_error(dispatcher, "delete_track", {"track_index": 0})
    assert error["code"] == protocol.BAD_REQUEST
    assert "Cannot delete the last track" in error["message"]


def test_get_track_shows_mixer_devices_and_clips():
    song, dispatcher = _setup("midi", returns=1)
    song.tracks[0].devices = [FakeDevice("Operator", "Operator", NATIVE_DEVICES["Operator"]())]
    song.tracks[0].devices[0].parameters[0].value = 0.0
    clip = _with_clip(song, dispatcher)
    song.tracks[0].duplicate_clip_to_arrangement(clip, 32.0)
    result = call_ok(dispatcher, "get_track", {"track_index": 0})
    assert result["mixer"] == {
        "volume": "0.0 dB",
        "pan": "C",
        "sends": [{"index": 0, "return_name": "A-Return", "level": "-inf dB"}],
        "mute": False,
        "solo": False,
        "arm": False,
    }
    assert result["devices"] == [
        {"index": 0, "name": "Operator", "class_name": "Operator", "is_on": False}
    ]
    assert result["clips"] == [
        {"scene_index": 0, "name": "Bass", "length": 16.0, "is_midi": True, "is_playing": False}
    ]
    assert result["arrangement_clips"] == [{"name": "Bass", "start_time": 32.0, "end_time": 48.0}]


# --- mixer ---------------------------------------------------------------------------


def test_set_mixer_volume_pan_sends_and_switches_in_one_undo_step():
    song, dispatcher = _setup("midi", returns=2)
    result = call_ok(
        dispatcher,
        "set_mixer",
        {
            "track_index": 0,
            "volume": "-6 dB",
            "pan": -0.5,
            "sends": [{"index": 1, "level": "-12 dB"}],
            "mute": True,
            "arm": True,
        },
    )
    assert result["volume"] == "-6.0 dB"
    assert result["pan"] == "25L"
    assert result["sends"][1]["level"] == "-12.0 dB"
    assert (result["mute"], result["solo"], result["arm"]) == (True, False, True)
    assert song.undo_log == ["begin", "end"]
    call_ok(dispatcher, "undo")
    assert song.tracks[0].mixer_device.volume.value == pytest.approx(0.85)
    assert not song.tracks[0].mute


def test_set_mixer_on_return_and_master():
    song, dispatcher = _setup("midi", returns=1)
    assert call_ok(dispatcher, "set_mixer", {"return_index": 0, "solo": True})["solo"] is True
    master = call_ok(dispatcher, "set_mixer", {"master": True, "volume": "-inf dB"})
    assert master["volume"] == "-inf dB"
    assert (master["mute"], master["solo"], master["arm"]) == (None, None, None)


@pytest.mark.parametrize(
    "params, message",
    [
        ({"volume": "0 dB"}, "exactly one of track_index"),
        ({"track_index": 0, "return_index": 0, "volume": "0 dB"}, "exactly one of track_index"),
        ({"track_index": 0}, "nothing to change"),
        ({"master": True, "mute": True}, "no mute, solo or arm"),
        ({"return_index": 0, "arm": True}, "cannot be armed"),
        ({"track_index": 0, "volume": "loud"}, "has no number"),
        ({"track_index": 0, "volume": "-3 dB", "sends": [{"index": 5, "level": "0 dB"}]}, "send 5"),
    ],
)
def test_set_mixer_rejects_bad_requests_without_partial_changes(params, message):
    song, dispatcher = _setup("midi", returns=1)
    error = call_error(dispatcher, "set_mixer", params)
    assert message in error["message"]
    assert song.tracks[0].mixer_device.volume.value == pytest.approx(0.85)


# --- clips ---------------------------------------------------------------------------


def test_get_clip_reports_loop_and_note_count():
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher)
    result = call_ok(dispatcher, "get_clip", SLOT)
    assert result["loop_end"] == 16.0
    assert result["note_count"] == 1
    assert result["is_midi"] is True


def test_replace_notes_is_one_undo_step_and_can_clear():
    song, dispatcher = _setup("midi")
    clip = _with_clip(song, dispatcher)
    notes = [
        {"pitch": 60, "start_time": 0, "duration": 1},
        {"pitch": 64, "start_time": 1, "duration": 1},
    ]
    assert call_ok(dispatcher, "replace_notes", {**SLOT, "notes": notes}) == {
        "removed": 1,
        "added": 2,
    }
    assert [note.pitch for note in clip.notes] == [60, 64]
    assert call_ok(dispatcher, "replace_notes", {**SLOT, "notes": []}) == {
        "removed": 2,
        "added": 0,
    }
    call_ok(dispatcher, "undo")
    restored = song.tracks[0].clip_slots[0].clip
    assert [note.pitch for note in restored.notes] == [60, 64]


@pytest.mark.parametrize(
    "change, expected",
    [
        ({"loop_end": 8}, (0.0, 8.0)),
        ({"loop_start": 20, "loop_end": 24}, (20.0, 24.0)),
        ({"loop_start": 4}, (4.0, 16.0)),
    ],
)
def test_set_clip_loop_orders_the_changes_live_accepts(change, expected):
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher)
    result = call_ok(dispatcher, "set_clip_loop", {**SLOT, **change})
    assert (result["loop_start"], result["loop_end"]) == expected
    assert result["length"] == expected[1] - expected[0]


def test_set_clip_loop_rejects_an_inverted_loop():
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher)
    error = call_error(dispatcher, "set_clip_loop", {**SLOT, "loop_start": 20})
    assert "must be before loop_end" in error["message"]
    assert call_error(dispatcher, "set_clip_loop", SLOT)["code"] == protocol.BAD_REQUEST


def test_duplicate_clip_to_arrangement():
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher)
    result = call_ok(dispatcher, "duplicate_clip_to_arrangement", {**SLOT, "time": 16})
    assert result == {"track_index": 0, "start_time": 16.0, "end_time": 32.0}
    assert len(song.tracks[0].arrangement_clips) == 1


def test_create_audio_clip_in_session_and_arrangement(tmp_path):
    song, dispatcher = _setup("audio", "midi")
    sample = tmp_path / "Loop 120.wav"
    sample.write_bytes(b"RIFF")
    path = str(sample)
    assert call_ok(
        dispatcher, "create_audio_clip", {"track_index": 0, "file_path": path, "scene_index": 0}
    ) == {"track_index": 0, "name": "Loop 120", "length": 8.0}
    call_ok(dispatcher, "create_audio_clip", {"track_index": 0, "file_path": path, "time": 32})
    assert song.tracks[0].arrangement_clips[0].start_time == 32.0
    for params, message in [
        ({"track_index": 0, "file_path": path}, "exactly one of scene_index or time"),
        ({"track_index": 0, "file_path": path, "scene_index": 0}, "already has a clip"),
        ({"track_index": 1, "file_path": path, "time": 0}, "not an audio track"),
        ({"track_index": 0, "file_path": str(tmp_path / "x.wav"), "time": 0}, "file not found"),
        ({"track_index": 0, "file_path": "loop.wav", "time": 0}, "absolute path"),
    ]:
        assert message in call_error(dispatcher, "create_audio_clip", params)["message"]


# --- automatización -------------------------------------------------------------------


def test_envelope_steps_ramp_between_points_and_hold_outside():
    steps = list(envelope_steps([(1.0, 0.0), (2.0, 1.0)], 0.5, 4.0))
    assert steps == [(0.0, 1.0, 0.0), (1.0, 0.5, 0.0), (1.5, 0.5, 0.5), (2.0, 2.0, 1.0)]
    assert list(envelope_steps([(0.0, 0.3)], 0.25, 4.0)) == [(0.0, 4.0, 0.3)]


def test_set_clip_envelope_writes_a_ramp_from_display_values():
    song, dispatcher = _setup("midi")
    song.tracks[0].devices = [FakeDevice("Operator", "Operator", NATIVE_DEVICES["Operator"]())]
    clip = _with_clip(song, dispatcher, length=4)
    result = call_ok(
        dispatcher,
        "set_clip_envelope",
        {
            **SLOT,
            "parameter": {"device_index": 0, "parameter_index": 1},
            "points": [
                {"time": 4, "display_value": "8 kHz"},
                {"time": 0, "display_value": "200 Hz"},
            ],
            "step": 1,
        },
    )
    assert result["parameter"] == "Filter Freq"
    assert (result["steps"], result["first"], result["last"]) == (4, "200.0 Hz", "8.00 kHz")
    envelope = clip.envelopes[id(song.tracks[0].devices[0].parameters[1])]
    values = [value for _, _, value in envelope.steps]
    assert values == sorted(values)


def test_set_clip_envelope_on_mixer_and_quantized_parameters():
    song, dispatcher = _setup("midi", returns=1)
    song.tracks[0].devices = [FakeDevice("Operator", "Operator", NATIVE_DEVICES["Operator"]())]
    clip = _with_clip(song, dispatcher, length=2)
    call_ok(
        dispatcher,
        "set_clip_envelope",
        {
            **SLOT,
            "parameter": {"mixer": "send", "send_index": 0},
            "points": [{"time": 0, "value": 0.5}],
        },
    )
    call_ok(
        dispatcher,
        "set_clip_envelope",
        {
            **SLOT,
            "parameter": {"device_index": 0, "parameter_index": 2},
            "points": [{"time": 0, "value": 0}, {"time": 2, "value": 2}],
            "step": 0.5,
        },
    )
    wave = clip.envelopes[id(song.tracks[0].devices[0].parameters[2])]
    assert all(value == int(value) for _, _, value in wave.steps)
    send = song.tracks[0].mixer_device.sends[0]
    assert call_ok(
        dispatcher,
        "clear_clip_envelope",
        {**SLOT, "parameter": {"mixer": "send", "send_index": 0}},
    ) == {"parameter": send.name}
    assert id(send) not in clip.envelopes


@pytest.mark.parametrize(
    "parameter, points, message",
    [
        ({"mixer": "send"}, [{"time": 0, "value": 0}], "needs send_index"),
        ({"device_index": 0}, [{"time": 0, "value": 0}], "both device_index and parameter_index"),
        ({"mixer": "volume", "device_index": 0}, [{"time": 0, "value": 0}], "or mixer"),
        ({"mixer": "volume"}, [{"time": 9, "value": 0.5}], "past the clip end"),
        ({"mixer": "volume"}, [{"time": 0}], "exactly one of value or display_value"),
    ],
)
def test_set_clip_envelope_rejects_bad_requests(parameter, points, message):
    song, dispatcher = _setup("midi")
    _with_clip(song, dispatcher, length=4)
    params = {**SLOT, "parameter": parameter, "points": points}
    assert message in call_error(dispatcher, "set_clip_envelope", params)["message"]
