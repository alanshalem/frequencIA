"""Arma un Dispatcher real (schemas reales + fakes del LOM) y valida resultados con jsonschema."""

from jsonschema import Draft202012Validator

from FrequencIA import protocol
from FrequencIA.browser_index import BrowserIndex
from FrequencIA.context import Context, detect_capabilities
from FrequencIA.dispatcher import Dispatcher
from FrequencIA.handlers import ALL_COMMANDS
from FrequencIA.validation import load_command_schemas
from tests.fakes import FakeApplication, FakeBrowser, FakeSong, fake_live_module
from tests.paths import COMMAND_SCHEMAS_DIR

SCHEMAS = load_command_schemas(COMMAND_SCHEMAS_DIR)


class NullLogger:
    def debug(self, *args, **kwargs):
        pass

    def info(self, *args, **kwargs):
        pass

    def error(self, *args, **kwargs):
        pass

    def exception(self, *args, **kwargs):
        pass


def def_validator(command, def_name):
    schema = SCHEMAS[command]
    return Draft202012Validator({"$defs": schema["$defs"], "$ref": f"#/$defs/{def_name}"})


def make_dispatcher(song=None, app=None, live=None, commands=ALL_COMMANDS, schemas=SCHEMAS):
    song = song if song is not None else FakeSong()
    live = live if live is not None else fake_live_module()
    app = app or FakeApplication(browser=FakeBrowser(song))
    browser = getattr(app, "browser", None)
    context = Context(
        get_song=lambda: song,
        app=app,
        live=live,
        capabilities=detect_capabilities(live, song, app),
        command_names=[command.name for command in commands],
        browser_index=None if browser is None else BrowserIndex(lambda: browser),
    )
    return Dispatcher(commands, schemas, context, NullLogger())


def call(dispatcher, cmd, params=None):
    request = {"v": protocol.PROTOCOL_VERSION, "id": "t1", "cmd": cmd, "params": params or {}}
    return dispatcher.dispatch(request)


def call_ok(dispatcher, cmd, params=None):
    response = call(dispatcher, cmd, params)
    assert response["ok"], response
    errors = list(def_validator(cmd, "result").iter_errors(response["result"]))
    assert not errors, f"{cmd} result does not match its schema: {errors[0].message}"
    return response["result"]


def call_error(dispatcher, cmd, params=None):
    response = call(dispatcher, cmd, params)
    assert not response["ok"], response
    return response["error"]
