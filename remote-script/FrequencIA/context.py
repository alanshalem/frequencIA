"""Dependencias que reciben los handlers. Nunca importan `Live` directamente: se inyecta."""


class Context:
    def __init__(self, get_song, app, live, capabilities=(), command_names=()):
        # `get_song` es un callable: el objeto Song puede cambiar al abrir otro set.
        # TODO(verify-lom): confirmar si Live recrea el Song (o el Remote Script) al cargar un set.
        self._get_song = get_song
        self.app = app
        self.live = live
        self.capabilities = sorted(capabilities)
        self.command_names = sorted(command_names)

    @property
    def song(self):
        return self._get_song()


def detect_capabilities(live, song):
    """Capacidades opcionales del LOM, detectadas por presencia de la API (no por versión)."""
    capabilities = []
    clip_module = getattr(live, "Clip", None)
    if hasattr(clip_module, "MidiNoteSpecification") and hasattr(
        getattr(clip_module, "Clip", None), "add_new_notes"
    ):
        capabilities.append("extended_notes")
    if hasattr(song, "begin_undo_step") and hasattr(song, "end_undo_step"):
        capabilities.append("undo_steps")
    return capabilities
