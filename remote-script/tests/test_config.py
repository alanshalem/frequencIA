import json

import pytest

from FrequencIA.config import DEFAULT_PORT, Config, ConfigError, load_config

TOKEN = "k" * 32


def _write(tmp_path, data):
    path = tmp_path / "frequencia.json"
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    return str(path)


def test_missing_file_uses_defaults_without_token(tmp_path):
    assert load_config(str(tmp_path / "missing.json")) == Config(DEFAULT_PORT, None)


def test_reads_port_and_token(tmp_path):
    path = _write(tmp_path, {"port": 9900, "token": TOKEN})
    assert load_config(path) == Config(9900, TOKEN)


@pytest.mark.parametrize(
    "data",
    [
        "{not json",
        [],
        {"port": 80},
        {"port": 70000},
        {"port": "9877"},
        {"port": True},
        {"token": "short"},
        {"token": 123},
        {"extra": 1},
    ],
)
def test_invalid_config_is_an_error(tmp_path, data):
    # Mejor no arrancar que arrancar sin el token que el usuario configuró.
    with pytest.raises(ConfigError):
        load_config(_write(tmp_path, data))
