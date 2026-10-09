"""Validador mínimo de JSON Schema para los `params` de cada comando.

Live no permite instalar `jsonschema`, así que acá se implementa solo el subconjunto de
palabras clave que usan protocol/schemas/commands. Un test garantiza que los schemas no
usen otras: una palabra clave no soportada es un bug del schema, no un error del cliente.
"""

import json
import os
import re

ANNOTATION_KEYWORDS = frozenset(
    ("$schema", "$id", "$defs", "title", "description", "default", "examples")
)
VALIDATION_KEYWORDS = frozenset(
    (
        "$ref",
        "type",
        "enum",
        "const",
        "properties",
        "required",
        "additionalProperties",
        "items",
        "minItems",
        "maxItems",
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "minLength",
        "maxLength",
        "pattern",
    )
)
SUPPORTED_KEYWORDS = ANNOTATION_KEYWORDS | VALIDATION_KEYWORDS

SCHEMA_SUFFIX = ".schema.json"
_REF_PREFIX = "#/$defs/"


class SchemaValidationError(ValueError):
    def __init__(self, path, message):
        super().__init__(f"{path}: {message}")
        self.path = path


def load_command_schemas(directory):
    """Lee `<cmd>.schema.json` de un directorio. Devuelve {cmd: schema}."""
    schemas = {}
    for filename in sorted(os.listdir(directory)):
        if filename.endswith(SCHEMA_SUFFIX):
            with open(os.path.join(directory, filename), encoding="utf-8") as handle:
                schemas[filename[: -len(SCHEMA_SUFFIX)]] = json.load(handle)
    return schemas


def validate_params(command_schema, params):
    """Valida `params` contra `$defs.params` del schema. Devuelve params normalizados."""
    return validate(params, command_schema["$defs"]["params"], command_schema, "params")


def validate(instance, schema, root=None, path="$"):
    """Valida `instance` y devuelve una copia normalizada (enteros como float → int)."""
    unsupported = set(schema) - SUPPORTED_KEYWORDS
    if unsupported:
        raise ValueError(f"unsupported keyword(s) in schema: {sorted(unsupported)}")

    if "$ref" in schema:
        instance = validate(instance, _resolve_ref(schema["$ref"], root), root, path)
    if "type" in schema:
        instance = _check_type(instance, schema["type"], path)
    if "enum" in schema and not any(_json_equal(instance, v) for v in schema["enum"]):
        _fail(path, f"must be one of {json.dumps(schema['enum'])}")
    if "const" in schema and not _json_equal(instance, schema["const"]):
        _fail(path, f"must be {json.dumps(schema['const'])}")

    if _is_number(instance):
        _check_number(instance, schema, path)
    elif isinstance(instance, str):
        _check_string(instance, schema, path)
    elif isinstance(instance, list):
        instance = _check_array(instance, schema, root, path)
    elif isinstance(instance, dict):
        instance = _check_object(instance, schema, root, path)
    return instance


def _fail(path, message):
    raise SchemaValidationError(path, message)


def _resolve_ref(ref, root):
    if root is None or not ref.startswith(_REF_PREFIX):
        raise ValueError(f"only local '#/$defs/...' refs are supported, got {ref!r}")
    return root["$defs"][ref[len(_REF_PREFIX) :]]


def _is_number(value):
    # En Python bool es subclase de int, pero en JSON no es un número.
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _json_equal(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    return a == b


def _matches_type(value, type_name):
    if type_name == "integer":
        return _is_number(value) and float(value).is_integer()
    if type_name == "number":
        return _is_number(value)
    expected = {
        "object": dict,
        "array": list,
        "string": str,
        "boolean": bool,
        "null": type(None),
    }[type_name]
    return isinstance(value, expected)


def _check_type(value, type_spec, path):
    names = type_spec if isinstance(type_spec, list) else [type_spec]
    for name in names:
        if _matches_type(value, name):
            # JSON no distingue 1 de 1.0: normalizamos para poder usarlo como índice.
            return int(value) if name == "integer" else value
    _fail(path, f"expected {' or '.join(names)}, got {_describe(value)}")


def _describe(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if _is_number(value):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    return "object"


def _check_number(value, schema, path):
    if "minimum" in schema and value < schema["minimum"]:
        _fail(path, f"must be >= {schema['minimum']}")
    if "maximum" in schema and value > schema["maximum"]:
        _fail(path, f"must be <= {schema['maximum']}")
    if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
        _fail(path, f"must be > {schema['exclusiveMinimum']}")
    if "exclusiveMaximum" in schema and value >= schema["exclusiveMaximum"]:
        _fail(path, f"must be < {schema['exclusiveMaximum']}")


def _check_string(value, schema, path):
    if "minLength" in schema and len(value) < schema["minLength"]:
        _fail(path, f"must have at least {schema['minLength']} character(s)")
    if "maxLength" in schema and len(value) > schema["maxLength"]:
        _fail(path, f"must have at most {schema['maxLength']} character(s)")
    if "pattern" in schema and not re.search(schema["pattern"], value):
        _fail(path, f"must match pattern {schema['pattern']}")


def _check_array(value, schema, root, path):
    if "minItems" in schema and len(value) < schema["minItems"]:
        _fail(path, f"must have at least {schema['minItems']} item(s)")
    if "maxItems" in schema and len(value) > schema["maxItems"]:
        _fail(path, f"must have at most {schema['maxItems']} item(s)")
    if "items" not in schema:
        return value
    return [validate(item, schema["items"], root, f"{path}[{i}]") for i, item in enumerate(value)]


def _check_object(value, schema, root, path):
    for key in schema.get("required", ()):
        if key not in value:
            _fail(path, f"missing required property '{key}'")
    properties = schema.get("properties", {})
    additional = schema.get("additionalProperties", True)
    result = {}
    for key, item in value.items():
        item_path = f"{path}.{key}"
        if key in properties:
            result[key] = validate(item, properties[key], root, item_path)
        elif additional is False:
            _fail(path, f"unknown property '{key}'")
        elif isinstance(additional, dict):
            result[key] = validate(item, additional, root, item_path)
        else:
            result[key] = item
    return result
