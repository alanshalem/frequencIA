import pytest

from FrequencIA.handlers import arrangement_envelopes


@pytest.fixture(autouse=True)
def _forget_arrangement_envelopes():
    # La memoria de envolventes es global (como en Live): cada test arranca sin nada.
    arrangement_envelopes.clear()
    yield
    arrangement_envelopes.clear()
