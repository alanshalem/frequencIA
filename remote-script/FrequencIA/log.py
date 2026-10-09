"""Logging: archivo rotativo propio + Log.txt de Live (solo desde el main thread)."""

import logging
import os
import threading
from logging.handlers import RotatingFileHandler

LOGGER_NAME = "frequencia"
LOG_FILENAME = "frequencia.log"
_MAX_BYTES = 1_000_000
_BACKUPS = 3


class _LiveLogHandler(logging.Handler):
    """Reenvía a `log_message` de Live solo desde el thread que lo creó (el main thread)."""

    def __init__(self, live_log):
        super().__init__(logging.INFO)
        self._live_log = live_log
        self._owner = threading.current_thread()

    def emit(self, record):
        if threading.current_thread() is not self._owner:
            return
        try:
            self._live_log(self.format(record))
        except Exception:
            self.handleError(record)


def create_logger(log_dir, live_log):
    """Configura el logger del script. Idempotente: Live puede recrear el script."""
    os.makedirs(log_dir, exist_ok=True)
    logger = logging.getLogger(LOGGER_NAME)
    for handler in list(logger.handlers):
        handler.close()
        logger.removeHandler(handler)
    logger.setLevel(logging.DEBUG)
    logger.propagate = False

    file_handler = RotatingFileHandler(
        os.path.join(log_dir, LOG_FILENAME),
        maxBytes=_MAX_BYTES,
        backupCount=_BACKUPS,
        encoding="utf-8",
    )
    file_handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s [%(threadName)s] %(message)s")
    )
    live_handler = _LiveLogHandler(live_log)
    live_handler.setFormatter(logging.Formatter("FrequencIA: %(message)s"))

    logger.addHandler(file_handler)
    logger.addHandler(live_handler)
    return logger
