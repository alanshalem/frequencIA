"""Única parte que depende del framework de Live. No se testea fuera de Live (ver checklist)."""

import os

import Live

# TODO(verify-lom): confirmar que _Framework sigue disponible en Live 12 (sí en Live 11).
from _Framework.ControlSurface import ControlSurface

from .log import create_logger
from .runtime import Runtime

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(SCRIPT_DIR, "logs")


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
        except Exception:
            self._logger.exception("could not start")
            self.show_message("FrequencIA: no se pudo iniciar (ver logs/frequencia.log)")

    def update_display(self):
        ControlSurface.update_display(self)
        # Live llama a update_display periódicamente en su main thread: es el único lugar
        # donde se toca el LOM. Se eligió sobre un loop con schedule_message porque no
        # depende de reagendarse (una excepción no lo corta).
        # TODO(verify-lom): medir la cadencia real (~100 ms) y si sigue con Live en segundo plano.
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
