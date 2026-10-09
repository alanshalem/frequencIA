"""Fakes del Live Object Model.

Imitan solo lo que usan los handlers y se comportan como Live en los casos que importan
(por ejemplo, `create_clip` en un slot ocupado levanta RuntimeError).
"""

from types import SimpleNamespace


class FakeDevice:
    def __init__(self, name, class_name):
        self.name = name
        self.class_name = class_name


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

    def create_midi_track(self, index):
        if not -1 <= index <= len(self.tracks):
            raise RuntimeError("Index out of range")
        track = FakeTrack("MIDI", kind="midi", scenes=len(self.scenes))
        if index == -1:
            self.tracks.append(track)
        else:
            self.tracks.insert(index, track)
        return track

    def begin_undo_step(self):
        self.undo_log.append("begin")

    def end_undo_step(self):
        self.undo_log.append("end")


class FakeApplication:
    def __init__(self, major=12, minor=2, bugfix=5):
        self._version = (major, minor, bugfix)

    def get_major_version(self):
        return self._version[0]

    def get_minor_version(self):
        return self._version[1]

    def get_bugfix_version(self):
        return self._version[2]


def fake_live_module():
    """Stand-in del módulo `Live` con lo que se inyecta a los handlers."""
    return SimpleNamespace(Clip=SimpleNamespace(Clip=FakeClip, MidiNoteSpecification=FakeNoteSpec))
