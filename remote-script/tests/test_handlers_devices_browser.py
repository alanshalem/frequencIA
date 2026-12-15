import pytest

from FrequencIA import protocol
from FrequencIA.browser_index import BrowserIndex
from tests.fakes import FakeApplication, FakeBrowser, FakeSong, FakeTrack
from tests.harness import call_error, call_ok, make_dispatcher


def _setup(*kinds):
    song = FakeSong(tracks=[FakeTrack(f"T{i}", kind=kind) for i, kind in enumerate(kinds)])
    return song, make_dispatcher(song=song)


# --- tracks: nombre y color -----------------------------------------------------------


def test_rename_and_color_a_track_in_one_undo_step_each():
    song, dispatcher = _setup("midi")
    assert call_ok(dispatcher, "rename_track", {"track_index": 0, "name": "Drums"}) == {
        "track_index": 0,
        "name": "Drums",
    }
    result = call_ok(dispatcher, "set_track_color", {"track_index": 0, "color": "#1aff2f"})
    assert result == {"track_index": 0, "color": "#1AFF2F"}
    assert song.undo_log == ["begin", "end", "begin", "end"]
    call_ok(dispatcher, "undo")
    call_ok(dispatcher, "undo")
    assert song.tracks[0].name == "T0"


# --- insert_device ---------------------------------------------------------------------


def test_insert_native_device_at_the_end_by_default():
    song, dispatcher = _setup("midi")
    call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": "Utility"})
    params = {"track_index": 0, "device_name": "Operator", "device_index": 0}
    result = call_ok(dispatcher, "insert_device", params)
    assert result == {
        "track_index": 0,
        "device_index": 0,
        "name": "Operator",
        "class_name": "Operator",
        "undo_steps": 1,
    }
    assert [device.name for device in song.tracks[0].devices] == ["Operator", "Utility"]


def test_insert_unknown_device_is_bad_request_with_the_reason():
    _, dispatcher = _setup("midi")
    error = call_error(dispatcher, "insert_device", {"track_index": 0, "device_name": "Moog"})
    assert error["code"] == protocol.BAD_REQUEST
    assert "Moog" in error["message"]


class Live11Track(FakeTrack):
    """Track sin Track.insert_device (Live 11)."""

    def __getattribute__(self, name):
        if name == "insert_device":
            raise AttributeError(name)
        return super().__getattribute__(name)


def test_insert_device_without_the_api_is_unsupported():
    song = FakeSong(tracks=[Live11Track("T0")])
    params = {"track_index": 0, "device_name": "Operator"}
    error = call_error(make_dispatcher(song=song), "insert_device", params)
    assert error["code"] == protocol.UNSUPPORTED


# --- parámetros ------------------------------------------------------------------------


def _with_operator():
    song, dispatcher = _setup("midi")
    call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": "Operator"})
    return song, dispatcher


def test_reads_parameters_with_display_text_and_options():
    _, dispatcher = _with_operator()
    result = call_ok(dispatcher, "get_device_parameters", {"track_index": 0, "device_index": 0})
    by_name = {parameter["name"]: parameter for parameter in result["parameters"]}
    assert by_name["Filter Freq"]["display"] == "20.00 kHz"
    assert by_name["Osc-A Wave"]["options"] == ["Sin", "Saw", "Square"]
    assert by_name["Device On"]["is_quantized"] is True


def test_sets_a_parameter_by_display_value_in_one_undo_step():
    song, dispatcher = _with_operator()
    params = {"track_index": 0, "device_index": 0, "parameter_index": 1, "display_value": "800 Hz"}
    result = call_ok(dispatcher, "set_device_parameter", params)
    assert result["display"] == "800.0 Hz"
    assert result["previous_display"] == "20.00 kHz"
    assert song.undo_log[-2:] == ["begin", "end"]


def test_sets_a_quantized_parameter_by_option_name_or_index():
    _, dispatcher = _with_operator()
    base = {"track_index": 0, "device_index": 0, "parameter_index": 2}
    by_name = call_ok(dispatcher, "set_device_parameter", {**base, "display_value": "saw"})
    assert by_name["display"] == "Saw"
    by_index = call_ok(dispatcher, "set_device_parameter", {**base, "value": 2})
    assert by_index["display"] == "Square"


@pytest.mark.parametrize(
    ("patch", "fragment"),
    [
        ({"value": 0.5, "display_value": "1 kHz"}, "exactly one"),
        ({}, "exactly one"),
        ({"value": 7}, "between 0.0 and 1.0"),
        ({"display_value": "-6 dB"}, "units"),
        ({"parameter_index": 9, "value": 0}, "parameter 9 does not exist"),
    ],
)
def test_parameter_errors_explain_what_to_fix(patch, fragment):
    _, dispatcher = _with_operator()
    params = {"track_index": 0, "device_index": 0, "parameter_index": 1, **patch}
    error = call_error(dispatcher, "set_device_parameter", params)
    assert error["code"] == protocol.BAD_REQUEST
    assert fragment in error["message"]


def test_wrong_option_lists_the_valid_ones():
    _, dispatcher = _with_operator()
    params = {"track_index": 0, "device_index": 0, "parameter_index": 2, "display_value": "Noise"}
    error = call_error(dispatcher, "set_device_parameter", params)
    assert "Sin, Saw, Square" in error["message"]


def test_disabled_parameter_is_refused():
    song, dispatcher = _with_operator()
    song.tracks[0].devices[0].parameters[1].is_enabled = False
    params = {"track_index": 0, "device_index": 0, "parameter_index": 1, "value": 0.5}
    assert "disabled" in call_error(dispatcher, "set_device_parameter", params)["message"]


def test_device_on_off():
    song, dispatcher = _with_operator()
    params = {"track_index": 0, "device_index": 0, "on": False}
    result = call_ok(dispatcher, "set_device_on", params)
    assert result == {"device_index": 0, "name": "Operator", "on": False}
    assert song.tracks[0].devices[0].parameters[0].value == 0.0


def test_missing_device_is_not_found():
    _, dispatcher = _setup("midi")
    params = {"track_index": 0, "device_index": 0}
    error = call_error(dispatcher, "get_device_parameters", params)
    assert error["code"] == protocol.NOT_FOUND
    assert "has 0 devices" in error["message"]


# --- browser ---------------------------------------------------------------------------


def test_search_finds_kits_presets_and_devices():
    _, dispatcher = _setup("midi")
    kits = call_ok(dispatcher, "browser_search", {"query": "909 core kit"})
    assert kits["complete"] is True
    assert kits["items"][0]["name"] == "909 Core Kit.adg"
    assert kits["items"][0]["category"] == "drums"
    bass = call_ok(dispatcher, "browser_search", {"query": "bass", "category": "sounds"})
    assert [item["name"] for item in bass["items"]] == ["Sub Bass.adv"]
    operator = call_ok(dispatcher, "browser_search", {"query": "operator"})["items"][0]
    assert operator == {
        "name": "Operator",
        "uri": "query:Operator",
        "category": "instruments",
        "path": "",
        "is_device": True,
    }


def test_presets_inside_devices_are_indexed_with_their_path():
    _, dispatcher = _setup("midi")
    [item] = call_ok(dispatcher, "browser_search", {"query": "dark bass"})["items"]
    assert item["path"] == "Operator/Bass"


def test_load_selects_the_track_and_loads_the_item():
    song, dispatcher = _setup("midi", "midi")
    uri = call_ok(dispatcher, "browser_search", {"query": "909"})["items"][0]["uri"]
    result = call_ok(dispatcher, "load_browser_item", {"track_index": 1, "uri": uri})
    assert result["devices"] == [{"name": "909 Core Kit", "class_name": "InstrumentGroupDevice"}]
    assert song.view.selected_track is song.tracks[1]


def test_load_unknown_uri_asks_to_search_first():
    _, dispatcher = _setup("midi")
    error = call_error(dispatcher, "load_browser_item", {"track_index": 0, "uri": "query:nope"})
    assert error["code"] == protocol.NOT_FOUND
    assert "search the browser first" in error["message"]


def test_without_browser_search_is_unsupported():
    song = FakeSong(tracks=[FakeTrack("T0")])
    dispatcher = make_dispatcher(song=song, app=FakeApplication())
    error = call_error(dispatcher, "browser_search", {"query": "x"})
    assert error["code"] == protocol.UNSUPPORTED


class StepClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        self.now += 0.001
        return self.now


def test_index_advances_in_small_budgets_until_complete():
    song = FakeSong()
    index = BrowserIndex(lambda: FakeBrowser(song), clock=StepClock())
    steps = 0
    while not index.advance(0.002):
        steps += 1
        assert steps < 100
    assert steps > 1, "the index must be built across several ticks"
    names = {entry.name for entry in index.search("kit")}
    assert names == {"909 Core Kit.adg", "808 Core Kit.adg"}


# --- delete_device ---------------------------------------------------------------------


def test_delete_device_removes_it_in_one_undo_step_and_reports_the_rest():
    song, dispatcher = _setup("audio")
    for name in ("Utility", "Simpler", "Compressor"):
        call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": name})
    song.undo_log.clear()
    result = call_ok(dispatcher, "delete_device", {"track_index": 0, "device_index": 1})
    assert result == {"track_index": 0, "device_index": 1, "name": "Simpler", "device_count": 2}
    assert [device.name for device in song.tracks[0].devices] == ["Utility", "Compressor"]
    assert song.undo_log == ["begin", "end"]
    call_ok(dispatcher, "undo")
    assert [device.name for device in song.tracks[0].devices] == [
        "Utility",
        "Simpler",
        "Compressor",
    ]


def test_delete_device_works_on_returns_and_master():
    song = FakeSong(tracks=[FakeTrack("T0")], return_tracks=[FakeTrack("A-Return", kind="return")])
    dispatcher = make_dispatcher(song=song)
    call_ok(dispatcher, "insert_device", {"return_index": 0, "device_name": "Utility"})
    result = call_ok(dispatcher, "delete_device", {"return_index": 0, "device_index": 0})
    assert result["track_index"] is None
    call_ok(dispatcher, "insert_device", {"master": True, "device_name": "Utility"})
    call_ok(dispatcher, "delete_device", {"master": True, "device_index": 0})
    assert list(song.master_track.devices) == []


def test_delete_device_rejects_a_missing_device_and_changes_nothing():
    song, dispatcher = _setup("audio")
    error = call_error(dispatcher, "delete_device", {"track_index": 0, "device_index": 0})
    assert error["code"] == protocol.NOT_FOUND
    assert "has 0 devices" in error["message"]
    assert list(song.tracks[0].devices) == []


# --- load_browser_item: device_index ---------------------------------------------------


def _probe_uri(dispatcher):
    return call_ok(dispatcher, "browser_search", {"query": "frequencia probe"})["items"][0]["uri"]


def test_load_with_device_index_puts_the_device_there_and_reports_where():
    song, dispatcher = _setup("audio")
    for name in ("Utility", "Simpler"):
        call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": name})
    uri = _probe_uri(dispatcher)
    result = call_ok(
        dispatcher, "load_browser_item", {"track_index": 0, "uri": uri, "device_index": 0}
    )
    assert result["device_index"] == 0
    assert [device["name"] for device in result["devices"]] == [
        "FrequencIA Probe",
        "Utility",
        "Simpler",
    ]


def test_load_with_device_index_in_the_middle_and_past_the_end():
    song, dispatcher = _setup("audio")
    for name in ("Utility", "Simpler"):
        call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": name})
    uri = _probe_uri(dispatcher)
    middle = call_ok(
        dispatcher, "load_browser_item", {"track_index": 0, "uri": uri, "device_index": 1}
    )
    assert middle["device_index"] == 1
    end = call_ok(
        dispatcher, "load_browser_item", {"track_index": 0, "uri": uri, "device_index": 99}
    )
    assert end["device_index"] == 3


def test_load_without_device_index_keeps_the_old_behaviour_and_reports_where_it_landed():
    song, dispatcher = _setup("audio")
    call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": "Utility"})
    result = call_ok(
        dispatcher, "load_browser_item", {"track_index": 0, "uri": _probe_uri(dispatcher)}
    )
    assert result["device_index"] == 1
    assert [device["name"] for device in result["devices"]] == ["Utility", "FrequencIA Probe"]


def test_load_with_device_index_reports_the_real_position_when_live_cannot_move_devices():
    song, dispatcher = _setup("audio")
    song.move_device = None
    call_ok(dispatcher, "insert_device", {"track_index": 0, "device_name": "Utility"})
    result = call_ok(
        dispatcher,
        "load_browser_item",
        {"track_index": 0, "uri": _probe_uri(dispatcher), "device_index": 0},
    )
    assert result["device_index"] == 1


def test_search_indexes_the_user_library():
    _, dispatcher = _setup("audio")
    items = call_ok(
        dispatcher, "browser_search", {"query": "FrequencIA Probe", "category": "user_library"}
    )["items"]
    assert [(item["name"], item["uri"]) for item in items] == [
        ("FrequencIA Probe.amxd", "userlibrary:FrequencIA%20Probe.amxd")
    ]
