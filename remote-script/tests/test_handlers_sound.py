from FrequencIA import protocol
from tests.fakes import NATIVE_DEVICES, FakeDevice, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def _setup():
    song = FakeSong(tracks=[FakeTrack("Kick"), FakeTrack("Bass")])
    song.tracks[1].devices = [FakeDevice("Operator", "Operator", NATIVE_DEVICES["Operator"]())]
    return song, make_dispatcher(song=song)


def test_set_device_parameters_by_alias_in_one_undo_step():
    song, dispatcher = _setup()
    result = call_ok(
        dispatcher,
        "set_device_parameters",
        {
            "track_index": 1,
            "device_index": 0,
            "changes": [
                {"names": ["Flt 1 Freq", "Filter Freq"], "display_value": "800 Hz"},
                {"names": ["osc-a  wave"], "display_value": "Saw"},
                {"names": ["Unison Voices"], "value": 4, "optional": True},
            ],
        },
    )
    assert [change["name"] for change in result["changed"]] == ["Filter Freq", "Osc-A Wave"]
    assert result["changed"][1] == {
        "name": "Osc-A Wave",
        "display": "Saw",
        "previous_display": "Sin",
    }
    assert result["skipped"] == [{"name": "Unison Voices", "reason": "not found"}]
    assert song.undo_log == ["begin", "end"]


def test_a_required_change_that_fails_changes_nothing():
    song, dispatcher = _setup()
    wave = song.tracks[1].devices[0].parameters[2]
    error = call_error(
        dispatcher,
        "set_device_parameters",
        {
            "track_index": 1,
            "device_index": 0,
            "changes": [
                {"names": ["Osc-A Wave"], "display_value": "Saw"},
                {"names": ["Osc-A Wave"], "display_value": "Wobble"},
            ],
        },
    )
    assert error["code"] == protocol.BAD_REQUEST
    assert "nothing was changed" in error["message"]
    assert wave.value == 0.0


def test_insert_device_with_parameters_on_a_return_and_on_the_master():
    song, dispatcher = _setup()
    song.create_return_track()
    result = call_ok(
        dispatcher,
        "insert_device",
        {
            "return_index": 0,
            "device_name": "Hybrid Reverb",
            "parameters": [
                {"names": ["Dry/Wet"], "display_value": "100 %"},
                {"names": ["Predelay"], "display_value": "20 ms"},
            ],
        },
    )
    assert result["track_index"] is None
    assert result["undo_steps"] == 2
    assert result["changed"][0]["display"] == "100 %"
    assert result["skipped"] == [{"name": "Predelay", "reason": "not found"}]
    call_ok(dispatcher, "insert_device", {"master": True, "device_name": "Utility"})
    assert [device.name for device in song.master_track.devices] == ["Utility"]
    detail = call_ok(dispatcher, "get_device_parameters", {"master": True, "device_index": 0})
    assert detail["name"] == "Utility"
    both = call_error(
        dispatcher, "get_device_parameters", {"master": True, "track_index": 0, "device_index": 0}
    )
    assert "exactly one of track_index, return_index or master" in both["message"]


def test_sidechain_from_the_kick_and_off_again():
    song, dispatcher = _setup()
    call_ok(dispatcher, "insert_device", {"track_index": 1, "device_name": "Compressor"})
    on = call_ok(
        dispatcher,
        "set_sidechain",
        {"track_index": 1, "device_index": 1, "source_track_index": 0},
    )
    assert on == {
        "device_index": 1,
        "name": "Compressor",
        "source": "Kick",
        "enabled": True,
        "undo_steps": 2,
    }
    compressor = song.tracks[1].devices[1]
    assert compressor.input_routing_channel.display_name == "Post FX"
    off = call_ok(
        dispatcher,
        "set_sidechain",
        {"track_index": 1, "device_index": 1, "source_track_index": None},
    )
    assert off["enabled"] is False
    itself = call_error(
        dispatcher, "set_sidechain", {"track_index": 1, "device_index": 1, "source_track_index": 1}
    )
    assert "cannot sidechain itself" in itself["message"]
    no_input = call_error(
        dispatcher, "set_sidechain", {"track_index": 1, "device_index": 0, "source_track_index": 0}
    )
    assert no_input["code"] == protocol.UNSUPPORTED


def test_meters_report_every_track_return_and_the_master():
    song, dispatcher = _setup()
    song.tracks[0].output_meter_level = 0.8
    song.master_track.output_meter_level = 0.9
    result = call_ok(dispatcher, "get_meters")
    assert result["tracks"][0] == {"index": 0, "name": "Kick", "level": 0.8}
    assert result["master"] == 0.9
    assert result["is_playing"] is False
