from tests.fakes import FakeDevice, FakeParameter, FakeRouting, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def _song():
    group = FakeTrack("Drums Bus", kind="group", color=0x00FF00)
    kick = FakeTrack("Kick", kind="audio", group_track=group)
    vox = FakeTrack("Vox", kind="audio", mute=True)
    song = FakeSong(tracks=[group, kick, vox])
    song.create_return_track()
    return song


def _audit(song):
    return call_ok(make_dispatcher(song=song), "get_session_audit")


def test_audit_lists_tracks_returns_and_master_with_kind_and_names():
    song = _song()
    result = _audit(song)
    assert [(t["index"], t["kind"], t["name"]) for t in result["tracks"]] == [
        (0, "track", "Drums Bus"),
        (1, "track", "Kick"),
        (2, "track", "Vox"),
    ]
    assert [(r["index"], r["kind"], r["name"]) for r in result["returns"]] == [
        (0, "return", "A-Return")
    ]
    assert result["master"]["kind"] == "master"
    assert result["master"]["name"] == "Master"
    assert result["master"]["mute"] is None
    assert result["master"]["solo"] is None


def test_audit_reports_color_group_mute_solo():
    result = _audit(_song())
    group, kick, vox = result["tracks"]
    assert group["color"] == "#00FF00"
    assert group["is_group"] is True
    assert group["group_index"] is None
    assert kick["is_group"] is False
    assert kick["group_index"] == 0
    assert vox["mute"] is True
    assert vox["solo"] is False


def test_audit_reports_routing_display_names_as_is():
    song = _song()
    song.tracks[1].output_routing_type = FakeRouting("No Output")
    song.tracks[1].output_routing_channel = FakeRouting("")
    song.tracks[1].input_routing_type = FakeRouting("Ext. In")
    song.tracks[1].input_routing_channel = FakeRouting("1/2")
    result = _audit(song)
    kick = result["tracks"][1]
    assert kick["output_routing"] == {"type": "No Output", "channel": ""}
    assert kick["input_routing"] == {"type": "Ext. In", "channel": "1/2"}
    assert result["master"]["input_routing"] == {"type": None, "channel": None}


def test_audit_reports_mixer_floats_display_strings_and_sends():
    song = _song()
    song.tracks[1].mixer_device.volume.value = 0.5
    song.tracks[1].mixer_device.panning.value = -0.5
    song.tracks[1].mixer_device.sends[0].value = 0.85
    kick = _audit(song)["tracks"][1]
    assert kick["volume"] == {"value": 0.5, "display": "-14.0 dB"}
    assert kick["pan"] == {"value": -0.5, "display": "25L"}
    assert kick["sends"] == [
        {"index": 0, "return_name": "A-Return", "value": 0.85, "display": "0.0 dB"}
    ]


def test_audit_reports_devices_with_latency_or_null():
    song = _song()
    limiter = FakeDevice("Limiter", "Limiter")
    limiter.latency_in_samples = 128
    limiter.latency_in_ms = 2.9
    eq = FakeDevice("EQ Eight", "Eq8", [FakeParameter("Device On", 0.0, items=("Off", "On"))])
    song.tracks[1].devices = [limiter, eq]
    song.master_track.devices = [FakeDevice("Glue", "GlueCompressor")]
    result = _audit(song)
    assert result["tracks"][1]["devices"] == [
        {
            "index": 0,
            "name": "Limiter",
            "class_name": "Limiter",
            "is_on": True,
            "latency_in_samples": 128,
            "latency_in_ms": 2.9,
        },
        {
            "index": 1,
            "name": "EQ Eight",
            "class_name": "Eq8",
            "is_on": False,
            "latency_in_samples": None,
            "latency_in_ms": None,
        },
    ]
    assert result["master"]["devices"][0]["latency_in_samples"] is None


def test_audit_reports_audio_clips_in_session_and_arrangement_with_nulls():
    song = _song()
    track = song.tracks[1]
    track.clip_slots[2].create_audio_clip("C:/audio/kick.wav")
    track.clip_slots[2].clip.file_path = "C:/audio/kick.wav"
    track.clip_slots[2].clip.sample_rate = 48000
    track.create_audio_clip("C:/audio/loop.wav", 16.0)
    song.create_midi_track(-1).clip_slots[0].create_clip(4)  # MIDI: no es de audio
    result = _audit(song)
    assert result["tracks"][1]["session_clips"] == [
        {"scene_index": 2, "name": "kick", "file_path": "C:/audio/kick.wav", "sample_rate": 48000}
    ]
    assert result["tracks"][1]["arrangement_clips"] == [
        {
            "arrangement_index": 0,
            "name": "loop",
            "start_time": 16.0,
            "end_time": 24.0,
            "file_path": None,
            "sample_rate": None,
        }
    ]
    assert result["tracks"][3]["session_clips"] == []


def test_audit_returns_null_not_an_error_when_the_live_version_lacks_attributes():
    song = _song()
    track = song.tracks[2]
    del track.output_routing_type
    del track.output_routing_channel
    del track.color
    del song.tracks[1].arrangement_clips
    result = _audit(song)
    vox = result["tracks"][2]
    assert vox["output_routing"] == {"type": None, "channel": None}
    assert vox["color"] is None
    assert result["tracks"][1]["arrangement_clips"] == []


def test_audit_rejects_unknown_params_and_is_not_undoable():
    song = _song()
    dispatcher = make_dispatcher(song=song)
    assert call_error(dispatcher, "get_session_audit", {"track_index": 0})["code"] == "BAD_REQUEST"
    call_ok(dispatcher, "get_session_audit")
    assert song.undo_log == []


class _NoClipsTrack(FakeTrack):
    """Como Live 12: master, returns y grupos lanzan RuntimeError al pedir clips."""

    def _raise(self):
        raise RuntimeError("Main, Group and Return Tracks have no arrangement clips")

    arrangement_clips = property(lambda self: self._raise(), lambda self, value: None)
    clip_slots = property(lambda self: self._raise(), lambda self, value: None)


def test_audit_survives_tracks_that_raise_on_clip_access():
    song = _song()
    song.master_track = _NoClipsTrack("Master", kind="audio")
    song.return_tracks = [_NoClipsTrack("A-Return", kind="audio")]
    result = _audit(song)
    assert result["master"]["arrangement_clips"] == []
    assert result["master"]["session_clips"] == []
    assert result["returns"][0]["arrangement_clips"] == []
