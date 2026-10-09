"""Contrato por comando: schemas + fixtures compartidos con TS, y registry ↔ schemas."""

import json

import pytest
from jsonschema import Draft202012Validator

from FrequencIA.handlers import ALL_COMMANDS
from FrequencIA.validation import SchemaValidationError, validate_params
from tests.harness import SCHEMAS, def_validator
from tests.paths import COMMAND_FIXTURES_DIR


def _fixtures(command):
    path = COMMAND_FIXTURES_DIR / f"{command}.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _cases(def_name, kind):
    cases = []
    for command in sorted(SCHEMAS):
        for case in _fixtures(command)[def_name][kind]:
            cases.append(pytest.param(command, case["value"], id=f"{command}: {case['name']}"))
    return cases


def test_every_registered_command_has_a_schema_and_vice_versa():
    assert {command.name for command in ALL_COMMANDS} == set(SCHEMAS)


def test_command_names_are_unique():
    names = [command.name for command in ALL_COMMANDS]
    assert len(names) == len(set(names))


@pytest.mark.parametrize("command", sorted(SCHEMAS))
def test_schema_is_valid_json_schema_with_params_and_result(command):
    schema = SCHEMAS[command]
    Draft202012Validator.check_schema(schema)
    assert {"params", "result"} <= set(schema["$defs"])


@pytest.mark.parametrize(("command", "value"), _cases("params", "valid"))
def test_valid_params(command, value):
    assert def_validator(command, "params").is_valid(value)
    validate_params(SCHEMAS[command], value)


@pytest.mark.parametrize(("command", "value"), _cases("params", "invalid"))
def test_invalid_params(command, value):
    assert not def_validator(command, "params").is_valid(value)
    with pytest.raises(SchemaValidationError):
        validate_params(SCHEMAS[command], value)


@pytest.mark.parametrize(("command", "value"), _cases("result", "valid"))
def test_valid_results(command, value):
    assert def_validator(command, "result").is_valid(value)


@pytest.mark.parametrize(("command", "value"), _cases("result", "invalid"))
def test_invalid_results(command, value):
    assert not def_validator(command, "result").is_valid(value)
