"""Integración: servidor TCP real + cola + dispatcher + fakes, con un "main thread" simulado."""

import shutil
import threading

import pytest

from FrequencIA.config import Config, ConfigError
from FrequencIA.runtime import Runtime
from tests.fakes import FakeApplication, FakeSong, FakeTrack, fake_live_module
from tests.harness import SCHEMAS, NullLogger
from tests.paths import COMMAND_SCHEMAS_DIR
from tests.test_server import Client

TOKEN = "r" * 32


@pytest.fixture
def running():
    song = FakeSong(tracks=[FakeTrack("Keys", kind="midi")])
    runtime = Runtime(
        Config(0, TOKEN), SCHEMAS, lambda: song, FakeApplication(), fake_live_module(), NullLogger()
    )
    runtime.start()
    stop = threading.Event()

    def live_main_thread():
        while not stop.wait(0.005):
            runtime.tick()

    thread = threading.Thread(target=live_main_thread, daemon=True)
    thread.start()
    yield runtime, song
    stop.set()
    thread.join(5)
    runtime.stop()


def test_creates_a_track_with_notes_end_to_end(running):
    runtime, song = running
    client = Client(runtime.port)

    hello = client.call("hello", {"token": TOKEN})
    assert hello["result"]["live_version"]["major"] == 12

    track = client.call("create_midi_track", {"name": "Bass"}, "2")["result"]
    assert track == {"track_index": 1, "name": "Bass"}

    slot = {"track_index": 1, "scene_index": 0}
    assert client.call("create_midi_clip", {**slot, "length": 4}, "3")["ok"]

    notes = [{"pitch": 45, "start_time": float(beat), "duration": 0.5} for beat in range(4)]
    added = client.call("add_notes", {**slot, "notes": notes}, "4")
    assert added["result"] == {"added": 4}

    info = client.call("get_session_info", {}, "5")["result"]
    assert [t["name"] for t in info["tracks"]] == ["Keys", "Bass"]
    assert len(song.tracks[1].clip_slots[0].clip.notes) == 4
    client.close()


def test_from_script_dir_requires_installed_schemas(tmp_path):
    with pytest.raises(ConfigError, match="reinstall"):
        Runtime.from_script_dir(
            str(tmp_path), FakeSong, FakeApplication(), fake_live_module(), NullLogger()
        )


def test_from_script_dir_reads_config_and_schemas(tmp_path):
    shutil.copytree(COMMAND_SCHEMAS_DIR, str(tmp_path / "schemas"))
    (tmp_path / "frequencia.json").write_text('{"port": 9999}', encoding="utf-8")
    runtime = Runtime.from_script_dir(
        str(tmp_path), FakeSong, FakeApplication(), fake_live_module(), NullLogger()
    )
    assert runtime.port == 9999
