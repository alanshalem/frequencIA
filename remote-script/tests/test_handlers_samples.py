from FrequencIA import protocol
from tests.fakes import FakeSimpler, FakeSong, FakeTrack, fake_live_module
from tests.harness import call_error, call_ok, make_dispatcher


def _setup(tmp_path, *kinds):
    song = FakeSong(tracks=[FakeTrack(f"T{i}", kind=kind) for i, kind in enumerate(kinds)])
    sample = tmp_path / "Kick 808.wav"
    sample.write_bytes(b"RIFF")
    return song, make_dispatcher(song=song), str(sample)


def test_load_sample_inserts_a_simpler_in_one_shot_mode_as_one_undo_step(tmp_path):
    song, dispatcher, path = _setup(tmp_path, "midi")
    result = call_ok(
        dispatcher, "load_sample", {"track_index": 0, "file_path": path, "one_shot": True}
    )
    assert result == {
        "track_index": 0,
        "device_index": 0,
        "sample": "Kick 808.wav",
        "undo_steps": 2,
    }
    simpler = song.tracks[0].devices[0]
    assert (simpler.sample_path, simpler.playback_mode) == (path, 1)
    assert song.undo_log == ["begin", "end"]
    # La carga del sample es un paso aparte: el primer undo no cambia nada visible.
    call_ok(dispatcher, "undo")
    assert song.tracks[0].devices[0].sample_path == path
    call_ok(dispatcher, "undo")
    assert song.tracks[0].devices == []


def test_load_sample_reuses_the_existing_simpler(tmp_path):
    song, dispatcher, path = _setup(tmp_path, "midi")
    song.tracks[0].devices = [FakeSimpler()]
    call_ok(dispatcher, "load_sample", {"track_index": 0, "file_path": path})
    assert len(song.tracks[0].devices) == 1
    assert song.tracks[0].devices[0].playback_mode == 0


def test_load_sample_explains_bad_requests(tmp_path):
    _, dispatcher, path = _setup(tmp_path, "audio", "midi")
    for params, message in [
        ({"track_index": 0, "file_path": path}, "not a MIDI track"),
        ({"track_index": 1, "file_path": str(tmp_path / "missing.wav")}, "file not found"),
        ({"track_index": 1, "file_path": "Kick.wav"}, "absolute path"),
    ]:
        error = call_error(dispatcher, "load_sample", params)
        assert error["code"] == protocol.BAD_REQUEST
        assert message in error["message"]
    text = tmp_path / "notes.txt"
    text.write_text("x")
    error = call_error(dispatcher, "load_sample", {"track_index": 1, "file_path": str(text)})
    assert "Live could not load the file" in error["message"]


def _kit(tmp_path):
    paths = {}
    for name in ("Kick", "Snare", "Hat"):
        path = tmp_path / f"{name}.wav"
        path.write_bytes(b"RIFF")
        paths[name] = str(path)
    return paths


def test_build_drum_rack_maps_each_sample_to_its_note(tmp_path):
    song, dispatcher, _ = _setup(tmp_path, "midi")
    kit = _kit(tmp_path)
    result = call_ok(
        dispatcher,
        "build_drum_rack",
        {
            "track_index": 0,
            "pads": [
                {"file_path": kit["Kick"], "note": 36, "name": "Kick"},
                {"file_path": kit["Hat"], "note": 42, "choke_group": 1},
            ],
        },
    )
    assert result == {
        "track_index": 0,
        "device_index": 0,
        "pads": [
            {"note": 36, "name": "Kick", "sample": "Kick.wav"},
            {"note": 42, "name": "", "sample": "Hat.wav"},
        ],
        "undo_steps": 3,
    }
    rack = song.tracks[0].devices[0]
    assert rack.class_name == "DrumGroupDevice"
    assert [(c.in_note, c.choke_group) for c in rack.chains] == [(36, 0), (42, 1)]
    simplers = [chain.devices[0] for chain in rack.chains]
    assert [(s.sample_path, s.playback_mode) for s in simplers] == [
        (kit["Kick"], 1),
        (kit["Hat"], 1),
    ]
    for _ in range(result["undo_steps"]):
        call_ok(dispatcher, "undo")
    assert song.tracks[0].devices == []


def test_build_drum_rack_checks_everything_before_touching_the_set(tmp_path):
    song, dispatcher, _ = _setup(tmp_path, "midi", "audio")
    kit = _kit(tmp_path)
    for params, code, message in [
        (
            {
                "track_index": 0,
                "pads": [
                    {"file_path": kit["Kick"], "note": 36},
                    {"file_path": kit["Hat"], "note": 36},
                ],
            },
            protocol.BAD_REQUEST,
            "its own note",
        ),
        (
            {"track_index": 0, "pads": [{"file_path": "Kick.wav", "note": 36}]},
            protocol.BAD_REQUEST,
            "absolute path",
        ),
        (
            {"track_index": 1, "pads": [{"file_path": kit["Kick"], "note": 36}]},
            protocol.BAD_REQUEST,
            "not a MIDI track",
        ),
    ]:
        error = call_error(dispatcher, "build_drum_rack", params)
        assert (error["code"], message in error["message"]) == (code, True)
    assert song.tracks[0].devices == []


def test_build_drum_rack_needs_live_12_3(tmp_path):
    song = FakeSong(tracks=[FakeTrack("T0", kind="midi")])
    live = fake_live_module()
    del live.RackDevice
    dispatcher = make_dispatcher(song=song, live=live)
    kit = _kit(tmp_path)
    error = call_error(
        dispatcher,
        "build_drum_rack",
        {"track_index": 0, "pads": [{"file_path": kit["Kick"], "note": 36}]},
    )
    assert error["code"] == protocol.UNSUPPORTED
    assert song.tracks[0].devices == []
