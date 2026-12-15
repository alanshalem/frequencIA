"""Índice del browser de Live, armado de a poco para no congelar el main thread.

Recorrer el browser es lento en librerías grandes. El índice avanza con un presupuesto de
tiempo: en los ticks ociosos (precalentado) y, si hace falta, un poco más al buscar.
Se recorre como lo hace el propio código de Ableton: iter_children / uri / is_loadable.
"""

import time
from collections import namedtuple

# Raíz del browser → categoría que ve el cliente.
ROOTS = (
    ("instruments", "instruments"),
    ("drums", "drums"),
    ("sounds", "sounds"),
    ("audio_effects", "audio_effects"),
    ("midi_effects", "midi_effects"),
    # Lo que el usuario instala (p. ej. la sonda de Max for Live de frequencIA).
    ("user_library", "user_library"),
)
MAX_DEPTH = 5
MAX_ENTRIES = 60000

Entry = namedtuple("Entry", ("name", "uri", "category", "path", "is_device", "item"))


def _children(item):
    # iter_children: verificado en Live 12.4.1. TODO(verify-lom): children en Live 11.
    children = getattr(item, "iter_children", None)
    if children is None:
        children = getattr(item, "children", ())
    return list(children)


class BrowserIndex:
    def __init__(self, get_browser, clock=time.monotonic):
        self._get_browser = get_browser
        self._clock = clock
        self._entries = []
        self._by_uri = {}
        self._stack = None
        self._complete = False

    @property
    def complete(self):
        return self._complete

    @property
    def size(self):
        return len(self._entries)

    def advance(self, budget_seconds):
        """Indexa durante hasta budget_seconds. Devuelve True si ya está completo."""
        if self._complete:
            return True
        if self._stack is None:
            self._stack = self._roots()
        deadline = self._clock() + budget_seconds
        while self._stack and self._clock() < deadline:
            category, item, path, depth = self._stack.pop()
            for child in _children(item):
                self._visit(category, child, path, depth)
        if not self._stack or len(self._entries) >= MAX_ENTRIES:
            self._complete = True
            self._stack = []
        return self._complete

    def search(self, query, category=None, limit=20):
        """Coincidencias por nombre (y carpeta), las mejores primero."""
        words = query.lower().split()
        if not words:
            return []
        scored = []
        for entry in self._entries:
            if category is not None and entry.category != category:
                continue
            score = _score(entry, query.lower(), words)
            if score > 0:
                scored.append((score, len(entry.name), entry))
        scored.sort(key=lambda scored_entry: (-scored_entry[0], scored_entry[1]))
        return [entry for _, _, entry in scored[:limit]]

    def get(self, uri):
        return self._by_uri.get(uri)

    def _roots(self):
        browser = self._get_browser()
        stack = []
        for attribute, category in reversed(ROOTS):
            root = getattr(browser, attribute, None)
            if root is not None:
                stack.append((category, root, (), 0))
        return stack

    def _visit(self, category, item, path, depth):
        name = item.name
        is_device = bool(getattr(item, "is_device", False))
        if getattr(item, "is_loadable", False) and item.uri not in self._by_uri:
            entry = Entry(name, item.uri, category, "/".join(path), is_device, item)
            self._entries.append(entry)
            self._by_uri[entry.uri] = entry
        # Bajar en carpetas y en devices (que contienen presets), no en cada preset o sample.
        is_leaf = getattr(item, "is_loadable", False) and not is_device
        if not is_leaf and depth < MAX_DEPTH:
            self._stack.append((category, item, path + (name,), depth + 1))


_PRESET_EXTENSIONS = (".adg", ".adv", ".alc", ".als", ".aupreset", ".vstpreset", ".fxp")


def _stem(name):
    lowered = name.lower()
    for extension in _PRESET_EXTENSIONS:
        if lowered.endswith(extension):
            return lowered[: -len(extension)]
    return lowered


def _score(entry, query, words):
    name = _stem(entry.name)
    if name == query:
        return 100
    haystack = f"{name} {entry.path.lower()}"
    if not all(word in haystack for word in words):
        return 0
    score = 10
    if name.startswith(query):
        score += 40
    if all(word in name for word in words):
        score += 20
    if entry.is_device:
        score += 5
    return score
