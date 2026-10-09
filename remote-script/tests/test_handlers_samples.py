from FrequencIA import protocol
from tests.fakes import FakeSimpler, FakeSong, FakeTrack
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
