"""Smoke test de surface.py con `Live` y `_Framework` falsos inyectados en sys.modules."""

import importlib
import json
import shutil
import socket
import sys
from types import ModuleType, SimpleNamespace

import pytest

from tests.fakes import FakeApplication, FakeSong, fake_live_module
from tests.paths import COMMAND_SCHEMAS_DIR
from tests.test_server import Client


class FakeControlSurface:
    def __init__(self, c_instance):
        self.c_instance = c_instance
        self.shown = []
        self.base_updates = 0
        self.disconnected = False
        self.scheduled = []
        self._song = FakeSong()

    def schedule_message(self, delay_in_ticks, callback):
        self.scheduled.append((delay_in_ticks, callback))

    def run_scheduled(self):
        """Simula un tick de Live: ejecuta los callbacks agendados hasta ahora."""
        due, self.scheduled = self.scheduled, []
        for _, callback in due:
            callback()

    def song(self):
        return self._song

    def log_message(self, *message):
        pass

    def show_message(self, message):
        self.shown.append(message)

    def update_display(self):
        self.base_updates += 1

    def disconnect(self):
        self.disconnected = True


def _free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class FakeTimer:
    """Stand-in de MidiRemoteScript.Timer (timer nativo de Live, lo usa ableton.v2)."""

    instances = []

    def __init__(self, callback, interval, repeat, name):
        self.callback = callback
        self.interval = interval
        self.repeat = repeat
        self.name = name
        self.running = False
        FakeTimer.instances.append(self)

    def start(self):
        self.running = True

    def stop(self):
        self.running = False


@pytest.fixture
def surface_module(monkeypatch, tmp_path):
    return _load_surface(monkeypatch, tmp_path, with_native_timer=False)


@pytest.fixture
def surface_with_timer(monkeypatch, tmp_path):
    return _load_surface(monkeypatch, tmp_path, with_native_timer=True)


def _load_surface(monkeypatch, tmp_path, with_native_timer):
    framework = ModuleType("_Framework")
    control_surface = ModuleType("_Framework.ControlSurface")
    control_surface.ControlSurface = FakeControlSurface
    live = SimpleNamespace(
        Application=SimpleNamespace(get_application=FakeApplication),
        Clip=fake_live_module().Clip,
    )
    monkeypatch.setitem(sys.modules, "Live", live)
    monkeypatch.setitem(sys.modules, "_Framework", framework)
    monkeypatch.setitem(sys.modules, "_Framework.ControlSurface", control_surface)
    midi_remote_script = ModuleType("MidiRemoteScript")
    if with_native_timer:
        midi_remote_script.Timer = FakeTimer
    monkeypatch.setitem(sys.modules, "MidiRemoteScript", midi_remote_script)
    FakeTimer.instances = []
    monkeypatch.delitem(sys.modules, "FrequencIA.surface", raising=False)
    module = importlib.import_module("FrequencIA.surface")
    monkeypatch.setattr(module, "SCRIPT_DIR", str(tmp_path))
    monkeypatch.setattr(module, "LOG_DIR", str(tmp_path / "logs"))
    return module


def _create(script_dir_ready, tmp_path, port=None):
    if script_dir_ready:
        shutil.copytree(COMMAND_SCHEMAS_DIR, str(tmp_path / "schemas"))
        (tmp_path / "frequencia.json").write_text(json.dumps({"port": port}), encoding="utf-8")
    from FrequencIA import create_instance

    return create_instance(c_instance=object())


def test_starts_server_and_executes_commands_on_update_display(surface_module, tmp_path):
    port = _free_port()
    surface = _create(True, tmp_path, port)
    try:
        assert surface.shown == [f"FrequencIA: escuchando en 127.0.0.1:{port}"]
        client = Client(port)
        client.send("set_tempo", {"tempo": 99})
        # El comando queda encolado hasta que Live llama a update_display (main thread).
        while surface._runtime._queue.pending_count() == 0:
            pass
        assert surface.song().tempo == 120.0
        surface.update_display()
        assert client.receive()["result"] == {"tempo": 99}
        assert surface.base_updates == 1
        client.close()
    finally:
        surface.disconnect()
    assert surface.disconnected


def test_startup_failure_never_raises_into_live(surface_module, tmp_path):
    surface = _create(False, tmp_path)
    assert surface.shown == ["FrequencIA: no se pudo iniciar (ver logs/frequencia.log)"]
    surface.update_display()
    surface.disconnect()
    log = (tmp_path / "logs" / "frequencia.log").read_text(encoding="utf-8")
    assert "reinstall the Remote Script" in log


def test_scheduled_tick_drains_commands_and_always_reschedules(surface_module, tmp_path):
    port = _free_port()
    surface = _create(True, tmp_path, port)
    try:
        assert [delay for delay, _ in surface.scheduled] == [1]
        client = Client(port)
        client.send("set_tempo", {"tempo": 98})
        while surface._runtime._queue.pending_count() == 0:
            pass
        surface.run_scheduled()
        assert client.receive()["result"] == {"tempo": 98}
        assert [delay for delay, _ in surface.scheduled] == [1]
        client.close()

        def broken_tick():
            raise RuntimeError("boom")

        surface._runtime.tick = broken_tick
        surface.run_scheduled()
        assert len(surface.scheduled) == 1, "an exception must not stop the tick loop"
    finally:
        surface.disconnect()
    surface.run_scheduled()
    assert surface.scheduled == [], "the loop stops after disconnect"


def test_native_timer_drains_commands_and_stops_on_disconnect(surface_with_timer, tmp_path):
    port = _free_port()
    surface = _create(True, tmp_path, port)
    try:
        (timer,) = FakeTimer.instances
        assert timer.running and timer.repeat and timer.interval <= 50
        assert surface.scheduled == [], "with a native timer the schedule_message loop is not used"
        client = Client(port)
        client.send("set_tempo", {"tempo": 97})
        while surface._runtime._queue.pending_count() == 0:
            pass
        timer.callback()
        assert client.receive()["result"] == {"tempo": 97}
        client.close()
    finally:
        surface.disconnect()
    assert not timer.running


class BrokenTimer:
    def __init__(self, **kwargs):
        raise TypeError("unexpected keyword argument 'callback'")


def test_unusable_native_timer_falls_back_to_schedule_message(surface_with_timer, tmp_path):
    surface_with_timer.MidiRemoteScript.Timer = BrokenTimer
    surface = _create(True, tmp_path, _free_port())
    try:
        assert surface._timer is None
        assert [delay for delay, _ in surface.scheduled] == [1]
        assert surface.shown[0].startswith("FrequencIA: escuchando")
    finally:
        surface.disconnect()


class LiveBaseTimer(FakeTimer):
    """Firma de Live.Base.Timer en Live 12.4.1 (Boost.Python: sin `name`)."""

    def __init__(self, callback, interval, repeat=False, start=False):
        FakeTimer.__init__(self, callback, interval, repeat, None)
        self.running = start


def test_live_base_timer_is_built_with_its_own_signature(surface_module, tmp_path):
    surface_module.Live.Base = SimpleNamespace(Timer=LiveBaseTimer)
    surface = _create(True, tmp_path, _free_port())
    try:
        (timer,) = FakeTimer.instances
        assert surface._timer is timer
        assert timer.running and timer.repeat and timer.interval <= 50
        assert surface.scheduled == []
    finally:
        surface.disconnect()
    assert not timer.running
