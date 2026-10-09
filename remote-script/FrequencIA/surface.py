"""Única parte que depende del framework de Live. Se prueba con fakes (test_surface.py)
y contra Live real con `pnpm live:check`."""

import os

import Live

# Verificado en Live 12.4.1; AbletonOSC y ableton-mcp lo usan en Live 11.
from _Framework.ControlSurface import ControlSurface

from .log import create_logger
from .runtime import Runtime

try:
    # Módulo nativo de Live: ableton.v2 lo usa para su timer principal (visto en el bytecode
    # de Live 12: MidiRemoteScript.Timer(callback=, interval=, repeat=, name=)).
    import MidiRemoteScript
except ImportError:
    MidiRemoteScript = None

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(SCRIPT_DIR, "logs")
_TIMER_INTERVAL_MS = 20
# schedule_message cuenta en ticks del host.
_TICK_DELAY = 1


class FrequencIA(ControlSurface):
    def __init__(self, c_instance):
        ControlSurface.__init__(self, c_instance)
        self._logger = create_logger(LOG_DIR, self.log_message)
        self._runtime = None
        self._timer = None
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
        (latencia mediana medida: ~330 ms). Un MidiRemoteScript.Timer propio baja eso a
        un intervalo de 20 ms. Si no existe, se usa un loop con schedule_message.
        """
        # TODO(verify-lom): confirmar que MidiRemoteScript.Timer existe en Live 11.
        timer_class = getattr(MidiRemoteScript, "Timer", None)
        if timer_class is None:
            self._logger.info("MidiRemoteScript.Timer not available; using schedule_message")
            self._scheduled_tick()
            return
        self._timer = timer_class(
            callback=self._tick,
            interval=_TIMER_INTERVAL_MS,
            repeat=True,
            name="frequencia_command_queue",
        )
        self._timer.start()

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
        try:
            self._runtime.tick()
        except Exception:
            self._logger.exception("tick failed")

    def disconnect(self):
        if self._timer is not None:
            self._timer.stop()
            self._timer = None
        if self._runtime is not None:
            self._runtime.stop()
            self._runtime = None
        self._logger.info("disconnected")
        ControlSurface.disconnect(self)
