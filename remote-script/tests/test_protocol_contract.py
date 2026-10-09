"""Contrato del protocolo: mismos schemas y fixtures que valida el lado TS."""

import json

import pytest
from jsonschema import Draft202012Validator

from FrequencIA import protocol
from tests.paths import PROTOCOL_DIR


def _read_json(relative_path):
    return json.loads((PROTOCOL_DIR / relative_path).read_text(encoding="utf-8"))


def _validator(name):
    schema = _read_json(f"schemas/{name}.schema.json")
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def _cases(name, kind):
    fixtures = _read_json(f"fixtures/{name}.json")
    return [pytest.param(case["message"], id=case["name"]) for case in fixtures[kind]]


REQUEST = _validator("request")
RESPONSE = _validator("response")


@pytest.mark.parametrize("message", _cases("request", "valid"))
def test_accepts_valid_request(message):
    assert REQUEST.is_valid(message)
    assert protocol.parse_request(json.dumps(message)) == message


@pytest.mark.parametrize("message", _cases("request", "invalid"))
def test_rejects_invalid_request(message):
    assert not REQUEST.is_valid(message)
    with pytest.raises(protocol.ProtocolError) as excinfo:
        protocol.parse_request(json.dumps(message))
    assert excinfo.value.code == protocol.BAD_REQUEST


@pytest.mark.parametrize("message", _cases("response", "valid"))
def test_schema_accepts_valid_response(message):
    assert RESPONSE.is_valid(message)


@pytest.mark.parametrize("message", _cases("response", "invalid"))
def test_schema_rejects_invalid_response(message):
    assert not RESPONSE.is_valid(message)


@pytest.mark.parametrize("result", [None, {"track_index": 4}, [1, 2], "x", 1.5])
def test_ok_response_matches_schema(result):
    assert RESPONSE.is_valid(protocol.ok_response("a1", result))


@pytest.mark.parametrize("code", protocol.ERROR_CODES)
def test_error_response_matches_schema_for_every_code(code):
    assert RESPONSE.is_valid(protocol.error_response("a1", code, "boom"))


def test_error_response_without_request_id_matches_schema():
    assert RESPONSE.is_valid(protocol.error_response(None, protocol.BAD_REQUEST, "invalid JSON"))


def test_error_codes_match_schema_enum():
    schema_codes = _read_json("schemas/response.schema.json")["$defs"]["error"]["properties"][
        "error"
    ]["properties"]["code"]["enum"]
    assert list(protocol.ERROR_CODES) == schema_codes


def test_error_response_rejects_unknown_code():
    with pytest.raises(ValueError):
        protocol.error_response("a1", "OOPS", "x")


def test_parse_request_rejects_malformed_json():
    with pytest.raises(protocol.ProtocolError) as excinfo:
        protocol.parse_request("{not json")
    assert excinfo.value.code == protocol.BAD_REQUEST
    assert excinfo.value.request_id is None


@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])
def test_parse_request_rejects_non_json_constants(constant):
    line = '{"v": 1, "id": "a1", "cmd": "set_tempo", "params": {"tempo": ' + constant + "}}"
    with pytest.raises(protocol.ProtocolError) as excinfo:
        protocol.parse_request(line)
    assert excinfo.value.code == protocol.BAD_REQUEST


def test_parse_request_keeps_id_of_invalid_request_for_the_error_reply():
    line = json.dumps({"v": 1, "id": "abc", "cmd": "BAD", "params": {}})
    with pytest.raises(protocol.ProtocolError) as excinfo:
        protocol.parse_request(line)
    assert excinfo.value.request_id == "abc"


def test_encode_produces_one_utf8_json_line():
    data = protocol.encode(protocol.ok_response("a1", {"name": "Bajo ñ"}))
    assert data.endswith(b"\n")
    assert data.count(b"\n") == 1
    assert json.loads(data.decode("utf-8"))["result"]["name"] == "Bajo ñ"


def test_encode_rejects_nan_because_it_is_not_valid_json():
    with pytest.raises(ValueError):
        protocol.encode(protocol.ok_response("a1", float("nan")))
