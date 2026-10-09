import importlib
import sys

import pytest

import FrequencIA


@pytest.fixture
def restored_modules():
    # El test descarta los módulos del paquete: al terminar se dejan como estaban para que el
    # resto de los tests siga usando las mismas clases.
    modules = {
        name: module for name, module in sys.modules.items() if name.startswith("FrequencIA")
    }
    attributes = dict(vars(FrequencIA))
    yield
    for name in [name for name in sys.modules if name.startswith("FrequencIA.")]:
        del sys.modules[name]
    sys.modules.update(modules)
    for name, value in attributes.items():
        setattr(FrequencIA, name, value)


def test_after_a_reload_every_module_shares_the_new_protocol_classes(restored_modules):
    import FrequencIA.dispatcher  # noqa: F401
    import FrequencIA.handlers.lookup  # noqa: F401

    FrequencIA.forget_loaded_modules()
    # El orden que rompía en Live: el dispatcher primero (from . import protocol), los handlers
    # después (from ..protocol import ProtocolError).
    dispatcher = importlib.import_module("FrequencIA.dispatcher")
    lookup = importlib.import_module("FrequencIA.handlers.lookup")
    assert lookup.ProtocolError is dispatcher.protocol.ProtocolError
    assert FrequencIA.protocol is dispatcher.protocol
