import pytest

from FrequencIA.validation import (
    SUPPORTED_KEYWORDS,
    SchemaValidationError,
    load_command_schemas,
    validate,
    validate_params,
)
from tests.paths import COMMAND_SCHEMAS_DIR


def _error(instance, schema, root=None):
    with pytest.raises(SchemaValidationError) as excinfo:
        validate(instance, schema, root)
    return str(excinfo.value)


@pytest.mark.parametrize(
    ("type_name", "good", "bad"),
    [
        ("object", {}, []),
        ("array", [], {}),
        ("string", "x", 1),
        ("boolean", False, 0),
        ("null", None, 0),
        ("integer", 3, 3.5),
        ("number", 3.5, "3.5"),
    ],
)
def test_type(type_name, good, bad):
    assert validate(good, {"type": type_name}) == good
    assert "expected " + type_name in _error(bad, {"type": type_name})


def test_booleans_are_not_numbers():
    assert "expected integer" in _error(True, {"type": "integer"})
    assert "expected number" in _error(False, {"type": "number"})


def test_integral_float_is_normalized_to_int():
    value = validate(4.0, {"type": "integer"})
    assert value == 4
    assert isinstance(value, int)


def test_type_list_allows_null():
    schema = {"type": ["integer", "null"], "minimum": 0}
    assert validate(None, schema) is None
    assert validate(2, schema) == 2
    assert "must be >= 0" in _error(-1, schema)


def test_numeric_bounds():
    schema = {"type": "number", "exclusiveMinimum": 0, "maximum": 10}
    assert validate(10, schema) == 10
    assert "must be > 0" in _error(0, schema)
    assert "must be <= 10" in _error(10.5, schema)
    assert "must be < 1" in _error(1, {"exclusiveMaximum": 1})


def test_string_constraints():
    schema = {"type": "string", "minLength": 1, "maxLength": 3, "pattern": "^[a-z]+$"}
    assert validate("abc", schema) == "abc"
    assert "at least 1" in _error("", schema)
    assert "at most 3" in _error("abcd", schema)
    assert "pattern" in _error("AB", schema)


def test_enum_and_const_do_not_confuse_booleans_with_numbers():
    assert "must be one of" in _error(True, {"enum": [1, "a"]})
    assert "must be 1" in _error(True, {"const": 1})
    assert validate("a", {"enum": [1, "a"]}) == "a"


def test_object_required_and_additional_properties_report_paths():
    schema = {
        "type": "object",
        "required": ["a"],
        "additionalProperties": False,
        "properties": {"a": {"type": "object", "properties": {"b": {"type": "integer"}}}},
    }
    assert "$: missing required property 'a'" in _error({}, schema)
    assert "$: unknown property 'z'" in _error({"a": {}, "z": 1}, schema)
    assert "$.a.b: expected integer" in _error({"a": {"b": "x"}}, schema)


def test_array_items_and_bounds_report_index():
    schema = {"type": "array", "minItems": 1, "maxItems": 2, "items": {"type": "integer"}}
    assert validate([1.0, 2], schema) == [1, 2]
    assert "at least 1 item" in _error([], schema)
    assert "at most 2 item" in _error([1, 2, 3], schema)
    assert "$[1]: expected integer" in _error([1, "x"], schema)


def test_local_refs_resolve_against_root():
    root = {"$defs": {"pitch": {"type": "integer", "maximum": 127}}}
    schema = {"type": "array", "items": {"$ref": "#/$defs/pitch"}}
    assert validate([60], schema, root) == [60]
    assert "$[0]: must be <= 127" in _error([128], schema, root)


def test_unsupported_keyword_is_a_schema_bug_not_a_validation_error():
    with pytest.raises(ValueError, match="unsupported keyword"):
        validate(1, {"oneOf": [{"type": "integer"}]})


def test_validate_params_prefixes_path_with_params():
    root = {"$defs": {"params": {"type": "object", "required": ["x"]}}}
    with pytest.raises(SchemaValidationError, match=r"^params: missing required property 'x'"):
        validate_params(root, {})


def _walk_keywords(schema, found):
    if isinstance(schema, dict):
        for key, value in schema.items():
            found.add(key)
            if key in ("properties", "$defs"):
                for sub in value.values():
                    _walk_keywords(sub, found)
            elif key in ("items", "additionalProperties") and isinstance(value, dict):
                _walk_keywords(value, found)
    return found


def test_command_schemas_only_use_supported_keywords():
    schemas = load_command_schemas(COMMAND_SCHEMAS_DIR)
    assert schemas, "no command schemas found"
    for name, schema in schemas.items():
        unsupported = _walk_keywords(schema, set()) - SUPPORTED_KEYWORDS
        assert not unsupported, f"{name} uses unsupported keywords: {sorted(unsupported)}"
