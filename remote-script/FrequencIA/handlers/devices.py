from ..dispatcher import Command
from ..display_values import DisplayValueError, solve_display_value
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from .lookup import get_device, get_track

DEVICE_ON = "Device On"


def _display(parameter, value):
    try:
        return str(parameter.str_for_value(value))
    except Exception:
        return str(value)


def _parameter_summary(index, parameter):
    summary = {
        "index": index,
        "name": parameter.name,
        "value": float(parameter.value),
        "min": float(parameter.min),
        "max": float(parameter.max),
        "is_quantized": bool(parameter.is_quantized),
        "is_enabled": bool(getattr(parameter, "is_enabled", True)),
        "display": _display(parameter, parameter.value),
    }
    if parameter.is_quantized:
        summary["options"] = [str(item) for item in parameter.value_items]
    return summary


def insert_device(ctx, params):
    track_index = params["track_index"]
    track = get_track(ctx.song, track_index)
    if not hasattr(track, "insert_device"):
        raise ProtocolError(
            UNSUPPORTED,
            "inserting devices by name needs Live 12; search the browser and load the item",
        )
    count = len(list(track.devices))
    index = params.get("device_index", -1)
    position = count if index == -1 or index > count else index
    try:
        # TODO(verify-lom): firma Track.insert_device(nombre, índice) en Live 12.
        track.insert_device(params["device_name"], position)
    except Exception as error:
        raise ProtocolError(
            BAD_REQUEST, f"Live could not insert '{params['device_name']}': {error}"
        ) from None
    device = list(track.devices)[position]
    return {
        "track_index": track_index,
        "device_index": position,
        "name": device.name,
        "class_name": device.class_name,
    }


def get_device_parameters(ctx, params):
    track = get_track(ctx.song, params["track_index"])
    device = get_device(track, params["track_index"], params["device_index"])
    return {
        "track_index": params["track_index"],
        "device_index": params["device_index"],
        "name": device.name,
        "class_name": device.class_name,
        "parameters": [_parameter_summary(i, p) for i, p in enumerate(device.parameters)],
    }


def _resolve_value(parameter, params):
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
            lambda value: _display(parameter, value),
            params["display_value"],
        )
    except DisplayValueError as error:
        raise ProtocolError(BAD_REQUEST, str(error)) from None


def set_device_parameter(ctx, params):
    track = get_track(ctx.song, params["track_index"])
    device = get_device(track, params["track_index"], params["device_index"])
    parameters = list(device.parameters)
    index = params["parameter_index"]
    if not 0 <= index < len(parameters):
        raise ProtocolError(
            BAD_REQUEST, f"parameter {index} does not exist ({len(parameters)} parameters)"
        )
    parameter = parameters[index]
    if not getattr(parameter, "is_enabled", True):
        raise ProtocolError(BAD_REQUEST, f"'{parameter.name}' is disabled (a macro may control it)")
    previous = _display(parameter, parameter.value)
    parameter.value = _resolve_value(parameter, params)
    return {
        "parameter_index": index,
        "name": parameter.name,
        "value": float(parameter.value),
        "display": _display(parameter, parameter.value),
        "previous_display": previous,
    }


def set_device_on(ctx, params):
    track = get_track(ctx.song, params["track_index"])
    device = get_device(track, params["track_index"], params["device_index"])
    switch = next((p for p in device.parameters if p.name == DEVICE_ON), None)
    if switch is None:
        raise ProtocolError(UNSUPPORTED, f"'{device.name}' has no '{DEVICE_ON}' parameter")
    switch.value = 1.0 if params["on"] else 0.0
    return {"device_index": params["device_index"], "name": device.name, "on": switch.value >= 0.5}


COMMANDS = (
    Command("insert_device", insert_device, undoable=True),
    Command("get_device_parameters", get_device_parameters, undoable=False),
    Command("set_device_parameter", set_device_parameter, undoable=True),
    Command("set_device_on", set_device_on, undoable=True),
)
