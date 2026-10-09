"""Config local del script (`frequencia.json`, lo escribe el instalador de la app)."""

import json
import os
from collections import namedtuple

CONFIG_FILENAME = "frequencia.json"
DEFAULT_PORT = 9877
MIN_TOKEN_LENGTH = 16
_FIELDS = frozenset(("port", "token"))

Config = namedtuple("Config", ("port", "token"))


class ConfigError(ValueError):
    pass


def load_config(path):
    """Sin archivo → defaults sin token. Archivo inválido → ConfigError (no arrancar sin token)."""
    if not os.path.exists(path):
        return Config(DEFAULT_PORT, None)
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except ValueError as error:
        raise ConfigError(f"{path}: invalid JSON ({error})") from None

    if not isinstance(data, dict):
        raise ConfigError(f"{path}: expected a JSON object")
    unknown = sorted(set(data) - _FIELDS)
    if unknown:
        raise ConfigError(f"{path}: unknown fields: {', '.join(unknown)}")

    port = data.get("port", DEFAULT_PORT)
    if isinstance(port, bool) or not isinstance(port, int) or not 1024 <= port <= 65535:
        raise ConfigError(f"{path}: port must be an integer between 1024 and 65535")

    token = data.get("token")
    if token is not None and not (isinstance(token, str) and len(token) >= MIN_TOKEN_LENGTH):
        raise ConfigError(f"{path}: token must be a string of at least {MIN_TOKEN_LENGTH} chars")
    return Config(port, token)
