"""Fakes del Live Object Model.

Imitan solo lo que usan los handlers y se comportan como Live en los casos que importan
(por ejemplo, `create_clip` en un slot ocupado levanta RuntimeError).
"""

import copy
from types import SimpleNamespace


class FakeParameter:
    """Stand-in de Live.DeviceParameter.DeviceParameter."""

    def __init__(
        self, name, value=0.0, minimum=0.0, maximum=1.0, items=(), display=None, enabled=True
    ):
        self.name = name
        self.value = value
        self.min = minimum
        self.max = maximum
        self.is_quantized = bool(items)
        self.value_items = tuple(items)
        self.is_enabled = enabled
        self._display = display

    def str_for_value(self, value):
        if self.is_quantized:
            return self.value_items[int(value)]
        return self._display(value) if self._display else f"{value:.2f}"

    def __str__(self):
        return self.str_for_value(self.value)


def _device_on():
    return FakeParameter("Device On", 1.0, 0.0, 1.0, items=("Off", "On"))


def _cutoff(value):
    hz = 20.0 * (1000.0**value)
    return f"{hz / 1000:.2f} kHz" if hz >= 1000 else f"{hz:.1f} Hz"


def _gain(value):
    return f"{value:.1f} dB"


# Devices "nativos" que acepta el fake de insert_device, con algunos parámetros reales.
NATIVE_DEVICES = {
    "Operator": lambda: [
        _device_on(),
        FakeParameter("Filter Freq", 1.0, display=_cutoff),
        FakeParameter("Osc-A Wave", 0.0, 0.0, 2.0, items=("Sin", "Saw", "Square")),
    ],
    "Utility": lambda: [_device_on(), FakeParameter("Gain", 0.0, -35.0, 35.0, display=_gain)],
}


class FakeDevice:
    def __init__(self, name, class_name, parameters=None):
        self.name = name
        self.class_name = class_name
        self.parameters = list(parameters) if parameters is not None else [_device_on()]


class FakeNoteSpec:
    """Stand-in de Live.Clip.MidiNoteSpecification (solo kwargs)."""

    def __init__(self, pitch, start_time, duration, velocity=100.0, mute=False):
        self.pitch = pitch
        self.start_time = start_time
        self.duration = duration
        self.velocity = velocity
        self.mute = mute


class FakeClip:
    def __init__(self, length, is_midi_clip=True):
        self.length = float(length)
        self.name = ""
        self.is_midi_clip = is_midi_clip
        self.notes = []

    def add_new_notes(self, specs):
        assert isinstance(specs, tuple), "Live expects a tuple of MidiNoteSpecification"
        self.notes.extend(specs)
        return list(range(len(self.notes) - len(specs), len(self.notes)))

    def get_notes_extended(self, from_pitch, pitch_span, from_time, time_span):
        return tuple(
            note
            for note in self.notes
            if from_pitch <= note.pitch < from_pitch + pitch_span
            and from_time <= note.start_time < from_time + time_span
        )


class FakeLegacyClip:
    """Clip sin la API extendida de notas (pre Live 11)."""

    def __init__(self, length):
        self.length = float(length)
        self.name = ""
        self.is_midi_clip = True


class FakeClipSlot:
    def __init__(self, track):
        self._track = track
        self.clip = None

    @property
    def has_clip(self):
        return self.clip is not None

    def create_clip(self, length):
        if self.has_clip:
            raise RuntimeError("Clip slot is not empty")
        if not self._track.has_midi_input:
            raise RuntimeError("Can only create MIDI clips on MIDI tracks")
        self.clip = FakeClip(length)


class FakeTrack:
    def __init__(
        self,
        name,
        kind="midi",
        color=0xFF3636,
        devices=(),
        group_track=None,
        mute=False,
        solo=False,
        arm=False,
        scenes=8,
    ):
        self.name = name
        self.color = color
        self.has_midi_input = kind == "midi"
        self.has_audio_input = kind == "audio"
        self.is_foldable = kind == "group"
        self.can_be_armed = kind in ("midi", "audio")
        self.group_track = group_track
        self.is_grouped = group_track is not None
        self.devices = list(devices)
        self.mute = mute
        self.solo = solo
        self.arm = arm
        self.clip_slots = [FakeClipSlot(self) for _ in range(scenes)]

    def insert_device(self, name, index):
        if name not in NATIVE_DEVICES:
            raise RuntimeError(f"Unknown device name: {name}")
        self.devices.insert(index, FakeDevice(name, name, NATIVE_DEVICES[name]()))


class FakeScene:
    def __init__(self, name):
        self.name = name


class FakeSong:
    def __init__(self, tracks=(), return_tracks=(), scenes=8):
        self.tempo = 120.0
        self.signature_numerator = 4
        self.signature_denominator = 4
        self.is_playing = False
        self.tracks = list(tracks)
        self.return_tracks = list(return_tracks)
        self.master_track = FakeTrack("Master", kind="audio")
        self.scenes = [FakeScene(f"Scene {i + 1}") for i in range(scenes)]
        self.view = SimpleNamespace(selected_track=None)
        self.undo_log = []
        self._undo_stack = []

    def create_midi_track(self, index):
        if not -1 <= index <= len(self.tracks):
            raise RuntimeError("Index out of range")
        track = FakeTrack("MIDI", kind="midi", scenes=len(self.scenes))
        if index == -1:
            self.tracks.append(track)
        else:
            self.tracks.insert(index, track)
        return track

    # Undo por snapshots: suficiente para que `undo` revierta un comando completo.
    def begin_undo_step(self):
        self.undo_log.append("begin")
        self._undo_stack.append(copy.deepcopy((self.tempo, self.tracks)))

    def end_undo_step(self):
        self.undo_log.append("end")

    @property
    def can_undo(self):
        return bool(self._undo_stack)

    def undo(self):
        self.undo_log.append("undo")
        self.tempo, self.tracks = self._undo_stack.pop()


class FakeBrowserItem:
    def __init__(self, name, uri=None, children=(), loadable=False, device=False):
        self.name = name
        self.uri = uri or f"query:{name}"
        self.is_loadable = loadable
        self.is_device = device
        self.iter_children = list(children)


class FakeBrowser:
    """Raíces del browser de Live; load_item carga en el track seleccionado."""

    def __init__(self, song):
        self._song = song
        self.loaded = []
        self.instruments = FakeBrowserItem(
            "Instruments",
            children=[
                FakeBrowserItem(
                    "Operator",
                    loadable=True,
                    device=True,
                    children=[
                        FakeBrowserItem(
                            "Bass", children=[FakeBrowserItem("Dark Bass.adv", loadable=True)]
                        )
                    ],
                )
            ],
        )
        self.drums = FakeBrowserItem(
            "Drums",
            children=[
                FakeBrowserItem("909 Core Kit.adg", loadable=True),
                FakeBrowserItem("808 Core Kit.adg", loadable=True),
            ],
        )
        self.sounds = FakeBrowserItem(
            "Sounds",
            children=[
                FakeBrowserItem("Bass", children=[FakeBrowserItem("Sub Bass.adv", loadable=True)])
            ],
        )
        self.audio_effects = FakeBrowserItem(
            "Audio Effects", children=[FakeBrowserItem("Reverb", loadable=True, device=True)]
        )
        self.midi_effects = FakeBrowserItem("MIDI Effects")

    def load_item(self, item):
        self.loaded.append(item.name)
        name = item.name.rsplit(".", 1)[0]
        self._song.view.selected_track.devices.append(FakeDevice(name, "InstrumentGroupDevice"))


class FakeApplication:
    def __init__(self, major=12, minor=2, bugfix=5, browser=None):
        self._version = (major, minor, bugfix)
        self.browser = browser

    def get_major_version(self):
        return self._version[0]

    def get_minor_version(self):
        return self._version[1]

    def get_bugfix_version(self):
        return self._version[2]


def fake_live_module():
    """Stand-in del módulo `Live` con lo que se inyecta a los handlers."""
    return SimpleNamespace(
        Clip=SimpleNamespace(Clip=FakeClip, MidiNoteSpecification=FakeNoteSpec),
        Track=SimpleNamespace(Track=FakeTrack),
    )
