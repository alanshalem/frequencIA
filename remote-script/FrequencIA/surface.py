"""Única parte que depende del framework de Live. Se prueba con fakes (test_surface.py)
y contra Live real con `pnpm live:check`."""

import os
import sys
import time

import Live

# Verificado en Live 12.4.1; AbletonOSC y ableton-mcp lo usan en Live 11.
from _Framework.ControlSurface import ControlSurface

from .log import create_logger
from .runtime import Runtime

try:
    # El runtime del Push 3 standalone expone MidiRemoteScript.Timer (visto en su bytecode).
    # En Live 12.4.1 de escritorio no existe: se prueba también Live.Base.Timer.
    import MidiRemoteScript
except ImportError:
    MidiRemoteScript = None

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(SCRIPT_DIR, "logs")
_TIMER_INTERVAL_MS = 20
# schedule_message cuenta en ticks del host.
_TICK_DELAY = 1
_TICKS_TO_MEASURE = 50


def _find_timer_class():
    """Timer nativo de Live con firma (callback, interval, repeat, name), si existe."""
    for source, owner in (
        ("Live.Base", getattr(Live, "Base", None)),
        ("MidiRemoteScript", MidiRemoteScript),
    ):
        timer_class = getattr(owner, "Timer", None)
        if timer_class is not None:
            return timer_class, source
    return None, "schedule_message"


class FrequencIA(ControlSurface):
    def __init__(self, c_instance):
        ControlSurface.__init__(self, c_instance)
        self._logger = create_logger(LOG_DIR, self.log_message)
        self._runtime = None
        self._timer = None
        self._tick_times = []
        try:
            runtime = Runtime.from_script_dir(
                SCRIPT_DIR, self.song, Live.Application.get_application(), Live, self._logger
            )
            runtime.start()
            self._runtime = runtime
            self._start_main_thread_loop()
            self._logger.info("listening on 127.0.0.1:%s", runtime.port)
            self.show_message(f"FrequencIA: escuchando en 127.0.0.1:{runtime.port}")
        except Exception:
            self._logger.exception("could not start")
            self.show_message("FrequencIA: no se pudo iniciar (ver logs/frequencia.log)")

    def _start_main_thread_loop(self):
        """Arranca lo que drena la cola de comandos en el main thread de Live.

        En Live 12.4.1, con _Framework, update_display y schedule_message corren a ~3 Hz
        (latencia mediana medida: ~330 ms). Un timer nativo propio (20 ms) lo bajaría;
        si no hay uno usable, se usa un loop con schedule_message.
        """
        # TODO(verify-lom): Live.Base.Timer no está verificado en ninguna versión; el log de
        # arranque dice cuál se usó y cada cuánto corre el tick (ver _log_tick_interval).
        timer_class, source = _find_timer_class()
        self._logger.info(
            "python %s; timer: %s; Live.Base timers: %s",
            sys.version.split()[0],
            source,
            [name for name in dir(getattr(Live, "Base", None)) if "imer" in name.lower()],
        )
        if timer_class is not None:
            try:
                if source == "Live.Base":
                    # Firma visible en el ArgumentError de Live 12.4.1:
                    # __init__(callback, int interval, bool repeat=False, bool start=False).
                    timer = timer_class(self._tick, _TIMER_INTERVAL_MS, True)
                else:
                    timer = timer_class(
                        callback=self._tick,
                        interval=_TIMER_INTERVAL_MS,
                        repeat=True,
                        name="frequencia_command_queue",
                    )
                timer.start()
                self._timer = timer
                return
            except Exception:
                self._logger.exception("native timer unusable; using schedule_message")
        self._scheduled_tick()

    def _scheduled_tick(self):
        # Se reagenda en finally: una excepción nunca corta el loop.
        try:
            self._tick()
        finally:
            if self._runtime is not None:
                self.schedule_message(_TICK_DELAY, self._scheduled_tick)

    def update_display(self):
        ControlSurface.update_display(self)
        self._tick()  # respaldo: también corre en el main thread

    def _tick(self):
        if self._runtime is None:
            return
        self._log_tick_interval()
        try:
            self._runtime.tick()
        except Exception:
            self._logger.exception("tick failed")

    def _log_tick_interval(self):
        """Una vez, tras unos ticks: registra cada cuánto corre el main thread (diagnóstico)."""
        if self._tick_times is None:
            return
        self._tick_times.append(time.monotonic())
        if len(self._tick_times) < _TICKS_TO_MEASURE:
            return
        gaps = sorted(b - a for a, b in zip(self._tick_times, self._tick_times[1:]))
        self._logger.info("main-thread tick median: %.0f ms", gaps[len(gaps) // 2] * 1000)
        self._tick_times = None

    def disconnect(self):
        if self._timer is not None:
            self._timer.stop()
            self._timer = None
        if self._runtime is not None:
            self._runtime.stop()
            self._runtime = None
        self._logger.info("disconnected")
        ControlSurface.disconnect(self)
