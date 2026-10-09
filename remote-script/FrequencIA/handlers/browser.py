from ..dispatcher import Command
from ..protocol import NOT_FOUND, UNSUPPORTED, ProtocolError
from .lookup import get_track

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


def load_browser_item(ctx, params):
    entry = _index(ctx).get(params["uri"])
    if entry is None:
        raise ProtocolError(NOT_FOUND, "unknown browser item; search the browser first")
    track = get_track(ctx.song, params["track_index"])
    # Live carga los items del browser en el track seleccionado.
    ctx.song.view.selected_track = track
    # load_item es sincrónico: el device ya está al volver (verificado en Live 12.4.1).
    ctx.app.browser.load_item(entry.item)
    return {
        "track_index": params["track_index"],
        "loaded": entry.name,
        "devices": [
            {"name": device.name, "class_name": device.class_name} for device in track.devices
        ],
    }


COMMANDS = (
    Command("browser_search", browser_search, undoable=False),
    Command("load_browser_item", load_browser_item, undoable=True),
)
