"""Valores de DeviceParameter: el texto que muestra Live y su conversión al valor interno."""

from ..display_values import DisplayValueError, solve_display_value
from ..protocol import BAD_REQUEST, ProtocolError


def display(parameter, value):
    try:
        return str(parameter.str_for_value(value))
    except Exception:
        return str(value)


def resolve_value(parameter, params):
    has_value = "value" in params
    if has_value == ("display_value" in params):
        raise ProtocolError(BAD_REQUEST, "pass exactly one of value or display_value")
    if parameter.is_quantized:
        options = [str(item) for item in parameter.value_items]
        if has_value:
            value = params["value"]
            if value != int(value) or not 0 <= value < len(options):
                raise ProtocolError(
                    BAD_REQUEST, f"value must be an option index 0..{len(options) - 1}"
                )
            return float(value)
        wanted = params["display_value"].strip().lower()
        for index, option in enumerate(options):
            if option.lower() == wanted:
                return float(index)
        raise ProtocolError(BAD_REQUEST, f"options are: {', '.join(options)}")
    minimum, maximum = float(parameter.min), float(parameter.max)
    if has_value:
        value = float(params["value"])
        if not minimum <= value <= maximum:
            raise ProtocolError(BAD_REQUEST, f"value must be between {minimum} and {maximum}")
        return value
    try:
        return solve_display_value(
            minimum,
            maximum,
            lambda value: display(parameter, value),
            params["display_value"],
        )
    except DisplayValueError as error:
        raise ProtocolError(BAD_REQUEST, str(error)) from None
