"""Registry `cmd → handler` (patrón Command). Corre siempre en el main thread de Live."""

import time
from collections import namedtuple
from contextlib import contextmanager

from . import protocol
from .validation import SchemaValidationError, validate_params

# undoable=True: el comando modifica el set y se envuelve en un único paso de undo
# (así el usuario lo deshace con un solo Ctrl+Z).
Command = namedtuple("Command", ("name", "handler", "undoable"))


@contextmanager
def undo_step(song):
    """Agrupa todos los cambios del comando en un solo Ctrl+Z, si la API existe."""
    # TODO(verify-lom): verificar en Live 11 y 12 que begin/end_undo_step agrupan los cambios
    # de un comando en un único paso de undo (ver docs/manual-test-checklist.md).
    if not (hasattr(song, "begin_undo_step") and hasattr(song, "end_undo_step")):
        yield
        return
    song.begin_undo_step()
    try:
        yield
    finally:
        song.end_undo_step()


class Dispatcher:
    def __init__(self, commands, schemas, context, logger):
        self._commands = {command.name: command for command in commands}
        self._schemas = schemas
        self._context = context
        self._logger = logger
        missing = sorted(set(self._commands) - set(schemas))
        if missing:
            logger.error("commands without schema (reinstall the script): %s", ", ".join(missing))

    def dispatch(self, request):
        """Ejecuta un request ya validado (sobre) y devuelve la respuesta. Nunca levanta."""
        cmd = request["cmd"]
        started = time.monotonic()
        try:
            response = protocol.ok_response(request["id"], self._execute(cmd, request["params"]))
        except protocol.ProtocolError as error:
            response = protocol.error_response(request["id"], error.code, error.message)
        except Exception as error:
            self._logger.exception("command %s failed", cmd)
            message = f"{type(error).__name__}: {error}"
            response = protocol.error_response(request["id"], protocol.INTERNAL, message)
        elapsed_ms = (time.monotonic() - started) * 1000
        status = "ok" if response["ok"] else response["error"]["code"]
        self._logger.debug("%s id=%s %s %.1fms", cmd, request["id"], status, elapsed_ms)
        return response

    def _execute(self, cmd, params):
        command = self._commands.get(cmd)
        if command is None:
            raise protocol.ProtocolError(protocol.NOT_FOUND, f"unknown command: {cmd}")
        schema = self._schemas.get(cmd)
        if schema is None:
            raise protocol.ProtocolError(
                protocol.INTERNAL, f"no schema installed for {cmd}; reinstall the Remote Script"
            )
        try:
            params = validate_params(schema, params)
        except SchemaValidationError as error:
            raise protocol.ProtocolError(protocol.BAD_REQUEST, str(error)) from None

        if not command.undoable:
            return command.handler(self._context, params)
        with undo_step(self._context.song):
            return command.handler(self._context, params)
