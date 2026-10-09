"""Única parte que depende del framework de Live. Se prueba con fakes (test_surface.py)
y contra Live real con `pnpm live:check`."""

import os

import Live

# Verificado en Live 12.4.1; AbletonOSC y ableton-mcp lo usan en Live 11.
from _Framework.ControlSurface import ControlSurface

from .log import create_logger
from .runtime import Runtime

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(SCRIPT_DIR, "logs")
# schedule_message cuenta en ticks de Live (~100 ms).
_TICK_DELAY = 1


class FrequencIA(ControlSurface):
    def __init__(self, c_instance):
        ControlSurface.__init__(self, c_instance)
        self._logger = create_logger(LOG_DIR, self.log_message)
        self._runtime = None
        try:
            runtime = Runtime.from_script_dir(
                SCRIPT_DIR, self.song, Live.Application.get_application(), Live, self._logger
            )
            runtime.start()
            self._runtime = runtime
            self._logger.info("listening on 127.0.0.1:%s", runtime.port)
            self.show_message(f"FrequencIA: escuchando en 127.0.0.1:{runtime.port}")
            self._scheduled_tick()
        except Exception:
            self._logger.exception("could not start")
            self.show_message("FrequencIA: no se pudo iniciar (ver logs/frequencia.log)")

    def _scheduled_tick(self):
        # Mecanismo principal: loop en el main thread vía schedule_message (~100 ms), como
        # AbletonOSC. En Live 12.4.1 update_display sola dio una latencia mediana de ~320 ms.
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
        if self._runtime is not None:
            self._runtime.stop()
            self._runtime = None
        self._logger.info("disconnected")
        ControlSurface.disconnect(self)
