"""Sobre del protocolo JSON-lines v1.

Espejo en Python de protocol/schemas/{request,response}.schema.json. Solo stdlib:
Live no instala dependencias, así que la validación se hace a mano y el test de
contrato verifica que coincida con los JSON Schemas.
"""

import json
import re

PROTOCOL_VERSION = 1
MAX_ID_LENGTH = 64

BAD_REQUEST = "BAD_REQUEST"
NOT_FOUND = "NOT_FOUND"
UNSUPPORTED = "UNSUPPORTED"
TIMEOUT = "TIMEOUT"
UNAUTHORIZED = "UNAUTHORIZED"
INTERNAL = "INTERNAL"
ERROR_CODES = (BAD_REQUEST, NOT_FOUND, UNSUPPORTED, TIMEOUT, UNAUTHORIZED, INTERNAL)

_REQUEST_FIELDS = frozenset(("v", "id", "cmd", "params"))
_CMD_PATTERN = re.compile(r"[a-z][a-z0-9_]*")


class ProtocolError(Exception):
    """Error que se devuelve al cliente como respuesta `ok: false`."""

    def __init__(self, code, message, request_id=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.request_id = request_id


def _is_valid_id(value):
    return isinstance(value, str) and 1 <= len(value) <= MAX_ID_LENGTH


def _is_int(value):
    # En Python bool es subclase de int: `True == 1`, pero en JSON no son lo mismo.
    return isinstance(value, int) and not isinstance(value, bool)


def _reject_constant(name):
    # json.loads acepta NaN/Infinity por defecto, pero no son JSON válido.
    raise ValueError(f"{name} is not valid JSON")


def parse_request(line):
    """Parsea una línea JSON y valida el sobre. Levanta ProtocolError(BAD_REQUEST)."""
    try:
        data = json.loads(line, parse_constant=_reject_constant)
    except ValueError as error:
        raise ProtocolError(BAD_REQUEST, f"invalid JSON: {error}") from None
    _validate_request(data)
    return data


def _validate_request(data):
    if not isinstance(data, dict):
        raise ProtocolError(BAD_REQUEST, "request must be a JSON object")

    request_id = data.get("id") if _is_valid_id(data.get("id")) else None

    def fail(message):
        raise ProtocolError(BAD_REQUEST, message, request_id)

    unknown = sorted(set(data) - _REQUEST_FIELDS)
    if unknown:
        fail("unknown fields: " + ", ".join(unknown))
    missing = sorted(_REQUEST_FIELDS - set(data))
    if missing:
        fail("missing fields: " + ", ".join(missing))
    if not (_is_int(data["v"]) and data["v"] == PROTOCOL_VERSION):
        fail(f"unsupported protocol version: {data['v']!r}")
    if request_id is None:
        fail(f"id must be a string of 1..{MAX_ID_LENGTH} characters")
    cmd = data["cmd"]
    if not (isinstance(cmd, str) and _CMD_PATTERN.fullmatch(cmd)):
        fail("cmd must be snake_case")
    if not isinstance(data["params"], dict):
        fail("params must be a JSON object")


def ok_response(request_id, result):
    return {"v": PROTOCOL_VERSION, "id": request_id, "ok": True, "result": result}


def error_response(request_id, code, message):
    if code not in ERROR_CODES:
        raise ValueError(f"unknown error code: {code}")
    return {
        "v": PROTOCOL_VERSION,
        "id": request_id,
        "ok": False,
        "error": {"code": code, "message": message},
    }


def encode(message):
    """Serializa un mensaje como una línea UTF-8. `allow_nan=False`: NaN no es JSON válido."""
    text = json.dumps(message, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    return (text + "\n").encode("utf-8")
