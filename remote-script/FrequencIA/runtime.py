"""Composición: config + schemas + dispatcher + cola + servidor. Testeable sin Live."""

import os

from .browser_index import BrowserIndex
from .command_queue import CommandQueue
from .config import CONFIG_FILENAME, ConfigError, load_config
from .context import Context, detect_capabilities
from .dispatcher import Dispatcher
from .handlers import ALL_COMMANDS
from .server import Server
from .validation import load_command_schemas

SCHEMAS_DIRNAME = "schemas"
# Indexado del browser en los ticks ociosos: poco por tick para no notarse en Live.
IDLE_INDEX_BUDGET_SECONDS = 0.005


class Runtime:
    def __init__(self, config, schemas, get_song, app, live, logger):
        has_browser = getattr(app, "browser", None) is not None
        self._browser_index = BrowserIndex(lambda: app.browser) if has_browser else None
        context = Context(
            get_song=get_song,
            app=app,
            live=live,
            capabilities=detect_capabilities(live, get_song(), app),
            command_names=[command.name for command in ALL_COMMANDS],
            browser_index=self._browser_index,
        )
        dispatcher = Dispatcher(ALL_COMMANDS, schemas, context, logger)
        self._queue = CommandQueue(dispatcher.dispatch)
        self._server = Server(config.port, config.token, self._queue.submit, logger)

    @classmethod
    def from_script_dir(cls, script_dir, get_song, app, live, logger):
        config = load_config(os.path.join(script_dir, CONFIG_FILENAME))
        schemas_dir = os.path.join(script_dir, SCHEMAS_DIRNAME)
        if not os.path.isdir(schemas_dir):
            raise ConfigError(f"{schemas_dir} is missing; reinstall the Remote Script")
        schemas = load_command_schemas(schemas_dir)
        return cls(config, schemas, get_song, app, live, logger)

    @property
    def port(self):
        return self._server.port

    def start(self):
        self._server.start()

    def tick(self):
        """Llamar desde el main thread de Live."""
        self._queue.drain()
        if self._browser_index is not None and self._queue.pending_count() == 0:
            self._browser_index.advance(IDLE_INDEX_BUDGET_SECONDS)

    def stop(self):
        self._server.stop()
        self._queue.close()
