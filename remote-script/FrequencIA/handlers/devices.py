from ..dispatcher import Command
from ..protocol import BAD_REQUEST, UNSUPPORTED, ProtocolError
from .lookup import get_device, get_track, get_track_target
from .parameters import display, resolve_value

DEVICE_ON = "Device On"
# Live 12.4.1 registra la inserción y los parámetros como dos pasos de undo aunque vayan en el
# mismo comando (medido con live:check, como al cargar samples).
INSERT_WITH_PARAMETERS_UNDO_STEPS = 2
# Lo mismo al prender el sidechain: el ruteo y S/C On quedan como dos pasos (live:check).
SIDECHAIN_ON_UNDO_STEPS = 2
SIDECHAIN_ON = "S/C On"


def _parameter_summary(index, parameter):
    summary = {
        "index": index,
        "name": parameter.name,
        "value": float(parameter.value),
        "min": float(parameter.min),
        "max": float(parameter.max),
        "is_quantized": bool(parameter.is_quantized),
        "is_enabled": bool(getattr(parameter, "is_enabled", True)),
        "display": display(parameter, parameter.value),
    }
    if parameter.is_quantized:
        summary["options"] = [str(item) for item in parameter.value_items]
    return summary


def _host_device(ctx, params):
    track, _, label = get_track_target(ctx.song, params)
    return get_device(track, label, params["device_index"])


def _normalize(name):
    return " ".join(str(name).lower().split())


class _Skip(Exception):
    def __init__(self, name, reason):
        Exception.__init__(self, reason)
        self.name = name
        self.reason = reason


def _resolve_change(parameters, by_name, change):
    """(parámetro, valor nuevo) de un cambio; _Skip si no se puede aplicar."""
    if ("parameter_index" in change) == ("names" in change):
        raise ProtocolError(
            BAD_REQUEST, "each change needs exactly one of parameter_index or names"
        )
    if "parameter_index" in change:
        index = change["parameter_index"]
        if not 0 <= index < len(parameters):
            raise _Skip(f"parameter {index}", f"does not exist ({len(parameters)} parameters)")
        parameter = parameters[index]
    else:
        found = [by_name[_normalize(n)] for n in change["names"] if _normalize(n) in by_name]
        if not found:
            raise _Skip(change["names"][0], "not found")
        parameter = found[0]
    if not getattr(parameter, "is_enabled", True):
        raise _Skip(parameter.name, "disabled (a macro may control it)")
    try:
        return parameter, resolve_value(parameter, change)
    except ProtocolError as error:
        raise _Skip(parameter.name, error.message) from None


def apply_changes(device, changes, strict):
    """Resuelve todos los cambios y recién después los aplica.

    strict: un cambio no opcional que no se puede aplicar corta todo (BAD_REQUEST) sin tocar
    el device; los opcionales se saltean y se informan. Sin strict, se saltea cualquiera.
    """
    parameters = list(device.parameters)
    by_name = {}
    for parameter in parameters:
        by_name.setdefault(_normalize(parameter.name), parameter)
    resolved, skipped = [], []
    for change in changes:
        try:
            resolved.append(_resolve_change(parameters, by_name, change))
        except _Skip as skip:
            if strict and not change.get("optional", False):
                raise ProtocolError(
                    BAD_REQUEST, f"'{skip.name}': {skip.reason}; nothing was changed"
                ) from None
            skipped.append({"name": skip.name, "reason": skip.reason})
    changed = []
    for parameter, value in resolved:
        previous = display(parameter, parameter.value)
        parameter.value = value
        changed.append(
            {
                "name": parameter.name,
                "display": display(parameter, parameter.value),
                "previous_display": previous,
            }
        )
    return changed, skipped


def insert_device(ctx, params):
    track, _, label = get_track_target(ctx.song, params)
    if not hasattr(track, "insert_device"):
        raise ProtocolError(
            UNSUPPORTED,
            "inserting devices by name needs Live 12; search the browser and load the item",
        )
    count = len(list(track.devices))
    index = params.get("device_index", -1)
    position = count if index == -1 or index > count else index
    try:
        # Track.insert_device(nombre, índice): verificado en Live 12.4.1 (también en returns y
        # master, que son Track). TODO(verify-lom): returns y master.
        track.insert_device(params["device_name"], position)
    except Exception as error:
        raise ProtocolError(
            BAD_REQUEST, f"Live could not insert '{params['device_name']}' on {label}: {error}"
        ) from None
    device = list(track.devices)[position]
    result = {
        "track_index": params.get("track_index"),
        "device_index": position,
        "name": device.name,
        "class_name": device.class_name,
        "undo_steps": INSERT_WITH_PARAMETERS_UNDO_STEPS if "parameters" in params else 1,
    }
    if "parameters" in params:
        # Mismo paso de undo que la inserción. Nunca falla: el device ya está en el set.
        result["changed"], result["skipped"] = apply_changes(
            device, params["parameters"], strict=False
        )
        # Para el fake: el paso extra que agrega Live (ver FakeSong.end_undo_step).
        device.pending_undo_step = True
    return result


def get_device_parameters(ctx, params):
    device = _host_device(ctx, params)
    return {
        "track_index": params.get("track_index"),
        "device_index": params["device_index"],
        "name": device.name,
        "class_name": device.class_name,
        "parameters": [_parameter_summary(i, p) for i, p in enumerate(device.parameters)],
    }


def set_device_parameter(ctx, params):
    device = _host_device(ctx, params)
    parameters = list(device.parameters)
    index = params["parameter_index"]
    if not 0 <= index < len(parameters):
        raise ProtocolError(
            BAD_REQUEST, f"parameter {index} does not exist ({len(parameters)} parameters)"
        )
    parameter = parameters[index]
    if not getattr(parameter, "is_enabled", True):
        raise ProtocolError(BAD_REQUEST, f"'{parameter.name}' is disabled (a macro may control it)")
    previous = display(parameter, parameter.value)
    parameter.value = resolve_value(parameter, params)
    return {
        "parameter_index": index,
        "name": parameter.name,
        "value": float(parameter.value),
        "display": display(parameter, parameter.value),
        "previous_display": previous,
    }


def set_device_parameters(ctx, params):
    device = _host_device(ctx, params)
    changed, skipped = apply_changes(device, params["changes"], strict=True)
    return {
        "device_index": params["device_index"],
        "name": device.name,
        "changed": changed,
        "skipped": skipped,
    }


def set_device_on(ctx, params):
    device = _host_device(ctx, params)
    switch = next((p for p in device.parameters if p.name == DEVICE_ON), None)
    if switch is None:
        raise ProtocolError(UNSUPPORTED, f"'{device.name}' has no '{DEVICE_ON}' parameter")
    switch.value = 1.0 if params["on"] else 0.0
    return {"device_index": params["device_index"], "name": device.name, "on": switch.value >= 0.5}


def delete_device(ctx, params):
    track, _, label = get_track_target(ctx.song, params)
    index = params["device_index"]
    device = get_device(track, label, index)
    name = device.name
    try:
        # Track.delete_device(índice): LOM de Live 12. TODO(verify-lom): returns y master.
        track.delete_device(index)
    except Exception as error:
        raise ProtocolError(
            BAD_REQUEST, f"Live could not delete '{name}' from {label}: {error}"
        ) from None
    return {
        "track_index": params.get("track_index"),
        "device_index": index,
        "name": name,
        "device_count": len(list(track.devices)),
    }


def set_sidechain(ctx, params):
    track_index = params["track_index"]
    device = get_device(get_track(ctx.song, track_index), track_index, params["device_index"])
    # TODO(verify-lom): Compressor / Glue Compressor / Gate exponen el ruteo del sidechain como
    # available_input_routing_types / input_routing_type (y *_channel), igual que Track.
    if not hasattr(device, "available_input_routing_types"):
        raise ProtocolError(
            UNSUPPORTED,
            f"'{device.name}' has no sidechain input here (use Compressor or Glue Compressor)",
        )
    switch = next((p for p in device.parameters if p.name == SIDECHAIN_ON), None)
    if switch is None:
        raise ProtocolError(UNSUPPORTED, f"'{device.name}' has no '{SIDECHAIN_ON}' parameter")
    source_index = params["source_track_index"]
    result = {"device_index": params["device_index"], "name": device.name}
    if source_index is None:
        switch.value = 0.0
        return dict(result, source=None, enabled=False, undo_steps=1)
    if source_index == track_index:
        raise ProtocolError(BAD_REQUEST, "a track cannot sidechain itself")
    source = get_track(ctx.song, source_index)
    options = list(device.available_input_routing_types)
    matches = [option for option in options if option.display_name == source.name]
    if not matches:
        offered = ", ".join(option.display_name for option in options[:12])
        raise ProtocolError(
            BAD_REQUEST,
            f"'{source.name}' is not offered as a sidechain source ({offered}); Live only offers "
            "tracks that output audio, so a MIDI track needs its instrument first",
        )
    if len(matches) > 1:
        raise ProtocolError(
            BAD_REQUEST, f"several tracks are called '{source.name}'; rename one first"
        )
    device.input_routing_type = matches[0]
    # Post FX: la señal del kick como suena (con su EQ y compresión).
    channels = list(getattr(device, "available_input_routing_channels", ()))
    post = [channel for channel in channels if "post" in channel.display_name.lower()]
    if post:
        device.input_routing_channel = post[0]
    switch.value = 1.0
    # Para el fake: el paso extra que agrega Live (ver FakeSong.end_undo_step).
    device.pending_undo_step = True
    return dict(
        result,
        source=matches[0].display_name,
        enabled=True,
        undo_steps=SIDECHAIN_ON_UNDO_STEPS,
    )


COMMANDS = (
    Command("insert_device", insert_device, undoable=True),
    Command("get_device_parameters", get_device_parameters, undoable=False),
    Command("set_device_parameter", set_device_parameter, undoable=True),
    Command("set_device_parameters", set_device_parameters, undoable=True),
    Command("set_device_on", set_device_on, undoable=True),
    Command("delete_device", delete_device, undoable=True),
    Command("set_sidechain", set_sidechain, undoable=True),
)
