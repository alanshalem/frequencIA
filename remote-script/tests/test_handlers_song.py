from types import SimpleNamespace

from FrequencIA import protocol
from FrequencIA.version import SCRIPT_VERSION
from tests.fakes import FakeApplication, FakeDevice, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def test_hello_reports_versions_capabilities_and_commands():
    result = call_ok(make_dispatcher(app=FakeApplication(11, 3, 21)), "hello")
    assert result["live_version"] == {"major": 11, "minor": 3, "bugfix": 21}
    assert result["script_version"] == SCRIPT_VERSION
    assert result["protocol_version"] == protocol.PROTOCOL_VERSION
    # Esta FakeApplication no trae browser: no se anuncia esa capacidad.
    assert result["capabilities"] == [
        "arrangement",
        "audio_clips",
        "clip_envelopes",
        "drum_rack_chains",
        "extended_notes",
        "insert_device",
        "undo_steps",
    ]
    assert "add_notes" in result["commands"]


def test_hello_capabilities_reflect_missing_apis():
    live = SimpleNamespace(Clip=SimpleNamespace(Clip=object))
    dispatcher = make_dispatcher(song=SimpleNamespace(), live=live, app=FakeApplication())
    result = call_ok(dispatcher, "hello")
    assert result["capabilities"] == []


def test_hello_accepts_token_param():
    call_ok(make_dispatcher(), "hello", {"token": "abc"})


def _song_with_group_and_return():
    group = FakeTrack("Drums", kind="group", color=0xFF3636)
    kick = FakeTrack(
        "Kick",
        kind="midi",
        color=0x00A0FF,
        group_track=group,
        arm=True,
        devices=[FakeDevice("Drum Rack", "DrumGroupDevice")],
    )
    vox = FakeTrack("Vox", kind="audio", color=0x1AFF2F, mute=True)
    reverb = FakeTrack("A-Reverb", kind="audio", devices=[FakeDevice("Reverb", "Reverb")])
    song = FakeSong(tracks=[group, kick, vox], return_tracks=[reverb], scenes=2)
    song.tempo = 124.0
    song.signature_numerator, song.signature_denominator = 7, 8
    return song


def test_get_session_info_summarizes_the_set():
    song = _song_with_group_and_return()
    song.view.selected_track = song.tracks[1]
    result = call_ok(make_dispatcher(song=song), "get_session_info")

    assert result["tempo"] == 124.0
    assert result["time_signature"] == {"numerator": 7, "denominator": 8}
    assert result["is_playing"] is False
    assert [t["type"] for t in result["tracks"]] == ["group", "midi", "audio"]
    assert result["tracks"][1] == {
        "index": 1,
        "name": "Kick",
        "type": "midi",
        "color": "#00A0FF",
        "group_index": 0,
        "mute": False,
        "solo": False,
        "arm": True,
        "devices": [{"name": "Drum Rack", "class_name": "DrumGroupDevice"}],
    }
    assert result["tracks"][0]["arm"] is None
    assert result["tracks"][2]["mute"] is True
    assert result["return_tracks"][0]["name"] == "A-Reverb"
    assert result["scenes"] == [{"index": 0, "name": "Scene 1"}, {"index": 1, "name": "Scene 2"}]
    assert result["selected_track"] == {"kind": "track", "index": 1}


def test_get_session_info_selected_return_and_master():
    song = _song_with_group_and_return()
    dispatcher = make_dispatcher(song=song)

    song.view.selected_track = song.return_tracks[0]
    assert call_ok(dispatcher, "get_session_info")["selected_track"] == {
        "kind": "return",
        "index": 0,
    }

    song.view.selected_track = song.master_track
    assert call_ok(dispatcher, "get_session_info")["selected_track"] == {
        "kind": "master",
        "index": None,
    }


def test_get_session_info_does_not_open_undo_step():
    song = FakeSong()
    call_ok(make_dispatcher(song=song), "get_session_info")
    assert song.undo_log == []


def test_set_tempo_updates_song_in_one_undo_step():
    song = FakeSong()
    assert call_ok(make_dispatcher(song=song), "set_tempo", {"tempo": 128}) == {"tempo": 128}
    assert song.tempo == 128
    assert song.undo_log == ["begin", "end"]


def test_set_tempo_out_of_range_is_bad_request():
    error = call_error(make_dispatcher(), "set_tempo", {"tempo": 5})
    assert error["code"] == protocol.BAD_REQUEST


class _Wrapper:
    """Simula dos wrappers distintos del mismo objeto de Live (mismo _live_ptr)."""

    def __init__(self, track, pointer):
        self._track = track
        self._live_ptr = pointer

    def __getattr__(self, name):
        return getattr(self._track, name)


def test_selected_track_matches_by_live_pointer_when_wrappers_differ():
    song = _song_with_group_and_return()
    song.tracks = [_Wrapper(track, i) for i, track in enumerate(song.tracks)]
    song.view.selected_track = _Wrapper(song.tracks[2]._track, 2)
    result = call_ok(make_dispatcher(song=song), "get_session_info")
    assert result["selected_track"] == {"kind": "track", "index": 2}
