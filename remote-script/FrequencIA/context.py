"""Dependencias que reciben los handlers. Nunca importan `Live` directamente: se inyecta."""


class Context:
    def __init__(self, get_song, app, live, capabilities=(), command_names=(), browser_index=None):
        # `get_song` es un callable: el objeto Song puede cambiar al abrir otro set.
        # TODO(verify-lom): confirmar si Live recrea el Song (o el Remote Script) al cargar un set.
        self._get_song = get_song
        self.app = app
        self.live = live
        self.capabilities = sorted(capabilities)
        self.command_names = sorted(command_names)
        self.browser_index = browser_index

    @property
    def song(self):
        return self._get_song()


def detect_capabilities(live, song, app=None):
    """Capacidades opcionales del LOM, detectadas por presencia de la API (no por versión)."""
    capabilities = []
    clip_module = getattr(live, "Clip", None)
    if hasattr(clip_module, "MidiNoteSpecification") and hasattr(
        getattr(clip_module, "Clip", None), "add_new_notes"
    ):
        capabilities.append("extended_notes")
    if hasattr(song, "begin_undo_step") and hasattr(song, "end_undo_step"):
        capabilities.append("undo_steps")
    # Track.insert_device: verificado en Live 12.4.1; no existe en Live 11.
    if hasattr(getattr(getattr(live, "Track", None), "Track", None), "insert_device"):
        capabilities.append("insert_device")
    if getattr(app, "browser", None) is not None:
        capabilities.append("browser")
    track_class = getattr(getattr(live, "Track", None), "Track", None)
    if hasattr(track_class, "duplicate_clip_to_arrangement"):
        capabilities.append("arrangement")
    if hasattr(getattr(getattr(live, "ClipSlot", None), "ClipSlot", None), "create_audio_clip"):
        capabilities.append("audio_clips")
    if hasattr(getattr(clip_module, "Clip", None), "create_automation_envelope"):
        capabilities.append("clip_envelopes")
    # RackDevice.insert_chain existe desde Live 12.3 (junto con Chain.insert_device e in_note).
    if hasattr(getattr(getattr(live, "RackDevice", None), "RackDevice", None), "insert_chain"):
        capabilities.append("drum_rack_chains")
    return capabilities
