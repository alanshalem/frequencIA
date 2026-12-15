from contextlib import suppress

from ..dispatcher import Command
from ..protocol import NOT_FOUND, UNSUPPORTED, ProtocolError
from .lookup import get_track, same_live_object

# Tiempo máximo que una búsqueda puede seguir indexando en el main thread.
SEARCH_BUDGET_SECONDS = 0.3


def _index(ctx):
    if ctx.browser_index is None:
        raise ProtocolError(UNSUPPORTED, "the Live browser is not available")
    return ctx.browser_index


def browser_search(ctx, params):
    index = _index(ctx)
    index.advance(SEARCH_BUDGET_SECONDS)
    entries = index.search(params["query"], params.get("category"), params.get("limit", 20))
    return {
        "items": [
            {
                "name": entry.name,
                "uri": entry.uri,
                "category": entry.category,
                "path": entry.path,
                "is_device": entry.is_device,
            }
            for entry in entries
        ],
        "complete": index.complete,
        "indexed": index.size,
    }


def _place(ctx, track, device, wanted):
    """Mueve el device recién cargado a `wanted`; si Live no puede, queda donde cayó."""
    devices = list(track.devices)
    current = next(
        (i for i, candidate in enumerate(devices) if same_live_object(candidate, device)), None
    )
    if current is None or current == wanted:
        return
    move = getattr(ctx.song, "move_device", None)
    if move is None:
        return
    with suppress(Exception):
        # Song.move_device(device, track, posición). TODO(verify-lom): disponible según versión.
        move(device, track, wanted)


def load_browser_item(ctx, params):
    entry = _index(ctx).get(params["uri"])
    if entry is None:
        raise ProtocolError(NOT_FOUND, "unknown browser item; search the browser first")
    track = get_track(ctx.song, params["track_index"])
    # Live carga los items del browser en el track seleccionado.
    ctx.song.view.selected_track = track
    before = list(track.devices)
    wanted = params.get("device_index")
    if wanted is not None:
        wanted = min(wanted, len(before))
        select = getattr(ctx.song.view, "select_device", None)
        # Live carga a la derecha del device seleccionado.
        if select is not None and 0 < wanted <= len(before):
            with suppress(Exception):
                select(before[wanted - 1])
    # load_item es sincrónico: el device ya está al volver (verificado en Live 12.4.1).
    ctx.app.browser.load_item(entry.item)
    after = list(track.devices)
    added = [device for device in after if not any(same_live_object(device, old) for old in before)]
    if wanted is not None and added:
        _place(ctx, track, added[0], wanted)
        after = list(track.devices)
    return {
        "track_index": params["track_index"],
        "loaded": entry.name,
        "device_index": next(
            (
                position
                for position, device in enumerate(after)
                if added and same_live_object(device, added[0])
            ),
            max(len(after) - 1, 0),
        ),
        "devices": [{"name": device.name, "class_name": device.class_name} for device in after],
    }


COMMANDS = (
    Command("browser_search", browser_search, undoable=False),
    Command("load_browser_item", load_browser_item, undoable=True),
)
