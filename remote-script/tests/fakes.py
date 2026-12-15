"""Fakes del Live Object Model.

Imitan solo lo que usan los handlers y se comportan como Live en los casos que importan
(por ejemplo, `create_clip` en un slot ocupado levanta RuntimeError).
"""

import copy
import sys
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


def _mixer_volume(value):
    # Como el fader de Live: 0.85 = 0 dB, 1.0 = +6 dB, 0 = -inf.
    if value <= 0.0:
        return "-inf dB"
    return (
        f"{(value - 0.85) * 40:.1f} dB" if value >= 0.5 else f"{-14 - (0.5 - value) * 140:.1f} dB"
    )


def _pan(value):
    amount = round(abs(value) * 50)
    if amount == 0:
        return "C"
    return f"{amount}{'L' if value < 0 else 'R'}"


class FakeMixer:
    """Stand-in de Live.MixerDevice.MixerDevice (volume, panning, sends)."""

    def __init__(self, sends=0):
        self.volume = FakeParameter("Track Volume", 0.85, display=_mixer_volume)
        self.panning = FakeParameter("Track Panning", 0.0, -1.0, 1.0, display=_pan)
        self.sends = [
            FakeParameter(f"Send {chr(65 + i)}", 0.0, display=_mixer_volume) for i in range(sends)
        ]


def _percent(value):
    return f"{value * 100:.0f} %"


def _ms(value):
    return f"{value * 1000:.1f} ms"


class FakeRouting:
    def __init__(self, display_name):
        self.display_name = display_name


class FakeCompressor:
    """Compressor con sidechain: las fuentes son los tracks del último FakeSong creado.

    Se guarda en la clase (no en la instancia) para que el undo por deepcopy no copie el set.
    """

    song = None

    def __init__(self):
        self.name = "Compressor"
        self.class_name = "Compressor2"
        self.parameters = [
            _device_on(),
            FakeParameter("Threshold", 1.0, display=lambda v: f"{(v - 1) * 60:.2f} dB"),
            FakeParameter("Ratio", 0.5, display=lambda v: f"{1 + v * 6:.2f} : 1"),
            FakeParameter("Attack", 0.01, display=_ms),
            FakeParameter("Release", 0.03, display=_ms),
            FakeParameter("S/C On", 0.0, 0.0, 1.0, items=("Off", "On")),
        ]
        self.input_routing_type = FakeRouting("No Input")
        self.input_routing_channel = FakeRouting("")

    @property
    def available_input_routing_types(self):
        tracks = FakeCompressor.song.tracks if FakeCompressor.song is not None else []
        return [FakeRouting("No Input")] + [FakeRouting(track.name) for track in tracks]

    @property
    def available_input_routing_channels(self):
        return [FakeRouting("Pre FX"), FakeRouting("Post FX"), FakeRouting("Post Mixer")]


# Devices "nativos" que acepta el fake de insert_device, con algunos parámetros reales.
NATIVE_DEVICES = {
    "Operator": lambda: [
        _device_on(),
        FakeParameter("Filter Freq", 1.0, display=_cutoff),
        FakeParameter("Osc-A Wave", 0.0, 0.0, 2.0, items=("Sin", "Saw", "Square")),
    ],
    "Utility": lambda: [_device_on(), FakeParameter("Gain", 0.0, -35.0, 35.0, display=_gain)],
    "EQ Eight": lambda: [
        _device_on(),
        FakeParameter("1 Filter On A", 1.0, 0.0, 1.0, items=("Off", "On")),
        FakeParameter(
            "1 Filter Type A",
            2.0,
            0.0,
            7.0,
            items=(
                "High Pass 48dB",
                "High Pass 12dB",
                "Low Shelf",
                "Bell",
                "Notch",
                "High Shelf",
                "Low Pass 12dB",
                "Low Pass 48dB",
            ),
        ),
        FakeParameter("1 Frequency A", 0.07, display=_cutoff),
    ],
    "Hybrid Reverb": lambda: [_device_on(), FakeParameter("Dry/Wet", 0.5, display=_percent)],
    "Wavetable": lambda: [
        _device_on(),
        FakeParameter(
            "Flt 1 Type",
            0.0,
            0.0,
            4.0,
            items=("Lowpass", "Highpass", "Bandpass", "Notch", "Morph"),
        ),
        FakeParameter("Flt 1 Freq", 1.0, display=_cutoff),
        FakeParameter("Amp Attack", 0.001, 0.0, 20.0, display=_ms),
    ],
}


class FakeDevice:
    def __init__(self, name, class_name, parameters=None):
        self.name = name
        self.class_name = class_name
        self.parameters = list(parameters) if parameters is not None else [_device_on()]


class FakeSimpler(FakeDevice):
    """Simpler: replace_sample carga un archivo; playback_mode 0 = Classic, 1 = One-Shot."""

    def __init__(self):
        FakeDevice.__init__(self, "Simpler", "OriginalSimpler")
        self.sample_path = None
        self.playback_mode = 0

    def replace_sample(self, path):
        if not path.lower().endswith((".wav", ".aif", ".aiff", ".flac", ".mp3")):
            raise RuntimeError("Unsupported file format")
        self.sample_path = path
        # Como en Live: la carga queda como un paso de undo propio (ver FakeSong.end_undo_step).
        self.pending_undo_step = True


class FakeChain:
    """Chain de un Drum Rack: in_note (-1 = All Notes), choke_group y sus devices."""

    def __init__(self):
        self.name = ""
        self.in_note = -1
        self.choke_group = 0
        self.devices = []

    def insert_device(self, name, index=None):
        if name != "Simpler":
            raise RuntimeError(f"Unknown device name: {name}")
        self.devices.insert(len(self.devices) if index is None else index, FakeSimpler())


class FakeDrumRack(FakeDevice):
    def __init__(self):
        FakeDevice.__init__(self, "Drum Rack", "DrumGroupDevice")
        self.chains = []

    def insert_chain(self, index=None):
        self.chains.insert(len(self.chains) if index is None else index, FakeChain())


class FakeNoteSpec:
    """Stand-in de Live.Clip.MidiNoteSpecification (solo kwargs)."""

    def __init__(
        self,
        pitch,
        start_time,
        duration,
        velocity=100.0,
        mute=False,
        probability=1.0,
        velocity_deviation=0.0,
        release_velocity=64.0,
    ):
        self.pitch = pitch
        self.start_time = start_time
        self.duration = duration
        self.velocity = velocity
        self.mute = mute
        self.probability = probability
        self.velocity_deviation = velocity_deviation
        self.release_velocity = release_velocity


class FakeEnvelope:
    """Stand-in de la envolvente de automatización de un clip."""

    def __init__(self):
        self.steps = []

    def insert_step(self, start, length, value):
        self.steps.append((start, length, value))

    def value_at_time(self, time):
        for start, length, value in reversed(self.steps):
            if start <= time < start + length:
                return value
        return None


class FakeClip:
    def __init__(self, length, is_midi_clip=True, name=""):
        self.length = float(length)
        self.name = name
        self.is_midi_clip = is_midi_clip
        self.notes = []
        self.looping = True
        self.loop_start = 0.0
        self.loop_end = float(length)
        self.start_marker = 0.0
        self.end_marker = float(length)
        self.is_playing = False
        self.envelopes = {}
        self.start_time = 0.0
        self.end_time = float(length)
        self.in_arrangement = False
        self.color = 0x10A4EE

    def __setattr__(self, name, value):
        # Live rechaza un loop invertido (y el largo sigue al loop).
        if name == "loop_start" and value >= getattr(self, "loop_end", float("inf")):
            raise RuntimeError("LoopStart behind LoopEnd")
        if name == "loop_end" and value <= getattr(self, "loop_start", -1.0):
            raise RuntimeError("LoopEnd before LoopStart")
        object.__setattr__(self, name, value)
        if name in ("loop_start", "loop_end") and hasattr(self, "loop_end"):
            object.__setattr__(self, "length", self.loop_end - self.loop_start)

    def remove_notes_extended(self, from_pitch, pitch_span, from_time, time_span):
        self.notes = [
            note
            for note in self.notes
            if not (
                from_pitch <= note.pitch < from_pitch + pitch_span
                and from_time <= note.start_time < from_time + time_span
            )
        ]

    def automation_envelope(self, parameter):
        # Como Live 12.4.1: en el Arrangement devuelve None aunque la curva exista.
        if self.in_arrangement:
            return None
        return self.envelopes.get(id(parameter))

    def create_automation_envelope(self, parameter):
        # Como Live 12.4.1: la API no crea envolventes en clips del Arrangement.
        if self.in_arrangement:
            raise RuntimeError("Not a session clip or parameter belongs to another track.")
        envelope = FakeEnvelope()
        self.envelopes[id(parameter)] = envelope
        return envelope

    def clear_envelope(self, parameter):
        self.envelopes.pop(id(parameter), None)

    def fire(self):
        self.is_playing = True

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


def _track_parameters(track):
    mixer = track.mixer_device
    yield mixer.volume
    yield mixer.panning
    yield from mixer.sends
    for device in track.devices:
        yield from device.parameters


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

    def create_audio_clip(self, path):
        if not self._track.has_audio_input:
            raise RuntimeError("Audio clips can only be created on audio tracks")
        self.clip = FakeClip(8.0, is_midi_clip=False, name=_stem(path))

    def fire(self):
        if self.clip is not None:
            self.clip.fire()

    def delete_clip(self):
        if self.clip is None:
            raise RuntimeError("No clip in slot")
        self.clip = None


def _stem(path):
    return path.replace("\\", "/").rsplit("/", 1)[-1].rsplit(".", 1)[0]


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
        self.mixer_device = FakeMixer()
        self.arrangement_clips = []
        # Pico del medidor de salida (0..1).
        self.output_meter_level = 0.0
        # Routing como en Live 11+: el test lo borra (`del`) para imitar una versión sin él.
        self.input_routing_type = FakeRouting("All Ins")
        self.input_routing_channel = FakeRouting("All Channels")
        self.output_routing_type = FakeRouting("Master")
        self.output_routing_channel = FakeRouting("")

    def stop_all_clips(self):
        for slot in self.clip_slots:
            if slot.clip is not None:
                slot.clip.is_playing = False

    def _place(self, clip, start):
        clip.in_arrangement = True
        clip.start_time = float(start)
        clip.end_time = float(start) + clip.length
        clip.muted = False
        self.arrangement_clips.append(clip)
        self.arrangement_clips.sort(key=lambda placed: placed.start_time)
        return clip

    def duplicate_clip_to_arrangement(self, clip, destination_time):
        # Como en Live, la copia lleva las notas, el loop y las envolventes del clip.
        copy_ = FakeClip(clip.length, clip.is_midi_clip, clip.name)
        copy_.notes = list(clip.notes)
        copy_.looping = clip.looping
        copy_.color = clip.color
        for key, envelope in clip.envelopes.items():
            copied = FakeEnvelope()
            copied.steps = list(envelope.steps)
            copy_.envelopes[key] = copied
        return self._place(copy_, destination_time)

    def create_midi_clip(self, start_time, length):
        if not self.has_midi_input:
            raise RuntimeError("Can only create MIDI clips on MIDI tracks")
        if not 0.0 <= start_time <= 1576800.0:
            raise RuntimeError("Time out of range")
        self._place(FakeClip(length), start_time)

    def delete_clip(self, clip):
        self.arrangement_clips.remove(clip)

    def create_audio_clip(self, file_path, position):
        if not self.has_audio_input:
            raise RuntimeError("Audio clips can only be created on audio tracks")
        return self._place(FakeClip(8.0, is_midi_clip=False, name=_stem(file_path)), position)

    def delete_device(self, index):
        del self.devices[index]

    def insert_device(self, name, index):
        if name == "Simpler":
            self.devices.insert(index, FakeSimpler())
            return
        if name == "Drum Rack":
            self.devices.insert(index, FakeDrumRack())
            return
        if name == "Compressor":
            self.devices.insert(index, FakeCompressor())
            return
        if name not in NATIVE_DEVICES:
            raise RuntimeError(f"Unknown device name: {name}")
        self.devices.insert(index, FakeDevice(name, name, NATIVE_DEVICES[name]()))


class FakeScene:
    def __init__(self, name, song=None):
        self.name = name
        self._song = song

    def __deepcopy__(self, memo):
        # Los snapshots de undo copian las escenas, no la canción entera.
        return FakeScene(self.name, self._song)

    def fire(self):
        index = self._song.scenes.index(self)
        for track in self._song.tracks:
            track.clip_slots[index].fire()
        self._song.is_playing = True


class FakeSong:
    def __init__(self, tracks=(), return_tracks=(), scenes=8):
        self.tempo = 120.0
        self.signature_numerator = 4
        self.signature_denominator = 4
        self.is_playing = False
        self.tracks = list(tracks)
        self.return_tracks = list(return_tracks)
        self.master_track = FakeTrack("Master", kind="audio")
        # El master no tiene input.
        del self.master_track.input_routing_type
        del self.master_track.input_routing_channel
        self.scenes = [FakeScene(f"Scene {i + 1}", self) for i in range(scenes)]
        self.view = SimpleNamespace(selected_track=None, selected_device=None)
        self.view.select_device = self._select_device
        FakeCompressor.song = self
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

    def _select_device(self, device):
        self.view.selected_device = device

    def move_device(self, device, target, position):
        """Song.move_device(device, track, posición): la posición final dentro del track."""
        target.devices.remove(device)
        target.devices.insert(position, device)

    def create_audio_track(self, index):
        if not -1 <= index <= len(self.tracks):
            raise RuntimeError("Index out of range")
        track = FakeTrack("Audio", kind="audio", scenes=len(self.scenes))
        self.tracks.insert(len(self.tracks) if index == -1 else index, track)
        return track

    def create_return_track(self):
        track = FakeTrack(f"{chr(65 + len(self.return_tracks))}-Return", kind="return")
        track.can_be_armed = False
        self.return_tracks.append(track)
        for other in self.tracks + self.return_tracks:
            other.mixer_device.sends.append(
                FakeParameter(
                    f"Send {chr(64 + len(self.return_tracks))}", 0.0, display=_mixer_volume
                )
            )
        return track

    def delete_track(self, index):
        if len(self.tracks) == 1:
            raise RuntimeError("Cannot delete the last track")
        del self.tracks[index]

    def delete_scene(self, index):
        del self.scenes[index]
        for track in self.tracks:
            del track.clip_slots[index]

    def create_scene(self, index):
        scene = FakeScene("", self)
        self.scenes.insert(len(self.scenes) if index == -1 else index, scene)
        for track in self.tracks:
            track.clip_slots.insert(
                len(track.clip_slots) if index == -1 else index, FakeClipSlot(track)
            )
        return scene

    # Transporte y loop del Arrangement. Como en Live 12.4.1, `loop` y `current_song_time`
    # se aplican en el tick siguiente: hasta `tick()` se lee el valor anterior.
    _deferred = None
    loop_start = 0.0
    loop_length = 16.0
    back_to_arranger = True
    cue_points = ()

    @property
    def current_song_time(self):
        return self.__dict__.get("_current_song_time", 0.0)

    @current_song_time.setter
    def current_song_time(self, value):
        self._defer("_current_song_time", float(value))

    @property
    def loop(self):
        return self.__dict__.get("_loop", False)

    @loop.setter
    def loop(self, value):
        self._defer("_loop", bool(value))

    def _defer(self, name, value):
        if self._deferred is None:
            self._deferred = {}
        self._deferred[name] = value

    def tick(self, seconds=0.0):
        """Aplica los cambios que Live deja para el próximo tick y, si suena, avanza."""
        self.__dict__.update(self._deferred or {})
        self._deferred = None
        if self.is_playing and seconds > 0:
            self._play_arrangement(self.current_song_time)
            self.__dict__["_current_song_time"] = (
                self.current_song_time + seconds * self.tempo / 60.0
            )

    def _play_arrangement(self, time):
        # Como Live: las envolventes de los clips que suenan mueven sus parámetros.
        for track in self.tracks:
            parameters = {id(p): p for p in _track_parameters(track)}
            for clip in track.arrangement_clips:
                if clip.start_time <= time < clip.end_time:
                    for key, envelope in clip.envelopes.items():
                        value = envelope.value_at_time(time - clip.start_time)
                        if key in parameters and value is not None:
                            parameters[key].value = value

    @property
    def song_length(self):
        ends = [clip.end_time for track in self.tracks for clip in track.arrangement_clips]
        return max(ends, default=0.0) + 4.0

    # Como Live: Play arranca desde el marcador de inicio, no desde current_song_time.
    insert_marker = 0.0

    def start_playing(self):
        self.is_playing = True
        self._defer("_current_song_time", self.insert_marker)

    def stop_playing(self):
        self.is_playing = False

    # Undo por snapshots: suficiente para que `undo` revierta un comando completo.
    def begin_undo_step(self):
        self.undo_log.append("begin")
        self._undo_stack.append(copy.deepcopy(self._undoable_state()))

    def _undoable_state(self):
        return (
            self.tempo,
            self.signature_numerator,
            self.signature_denominator,
            self.tracks,
            self.return_tracks,
            self.master_track,
            self.scenes,
        )

    def end_undo_step(self):
        self.undo_log.append("end")
        # Como Live 12.4.1 (medido con live:check): un comando que falla no deja un paso vacío.
        if sys.exc_info()[0] is not None:
            self._undo_stack.pop()
            return
        loaded = [
            device
            for track in self.tracks + self.return_tracks + [self.master_track]
            for device in _all_devices(track.devices)
            if getattr(device, "pending_undo_step", False)
        ]
        # Como Live: un paso extra (con todo ya cargado) aunque el comando cargue varios samples.
        for device in loaded:
            device.pending_undo_step = False
        if loaded:
            self._undo_stack.append(copy.deepcopy(self._undoable_state()))

    @property
    def can_undo(self):
        return bool(self._undo_stack)

    def undo(self):
        self.undo_log.append("undo")
        (
            self.tempo,
            self.signature_numerator,
            self.signature_denominator,
            self.tracks,
            self.return_tracks,
            self.master_track,
            self.scenes,
        ) = self._undo_stack.pop()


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
            "Audio Effects",
            children=[
                FakeBrowserItem("Reverb", loadable=True, device=True),
                FakeBrowserItem(
                    "Max Audio Effect",
                    device=True,
                    children=[FakeBrowserItem("FrequencIA Probe.amxd", loadable=True)],
                ),
            ],
        )
        self.midi_effects = FakeBrowserItem("MIDI Effects")
        self.user_library = FakeBrowserItem(
            "User Library",
            children=[
                FakeBrowserItem(
                    "Presets",
                    children=[
                        FakeBrowserItem(
                            "FrequencIA Probe.amxd",
                            uri="userlibrary:FrequencIA%20Probe.amxd",
                            loadable=True,
                            device=True,
                        )
                    ],
                )
            ],
        )

    def load_item(self, item):
        self.loaded.append(item.name)
        name = item.name.rsplit(".", 1)[0]
        if name == "FrequencIA Probe":
            # El device de Max for Live: dos live.numbox automatizables (probe_id y port).
            parameters = [
                _device_on(),
                FakeParameter("probe_id", 0.0, 0.0, 255.0),  # Live: int de M4L = 0..255
                FakeParameter("port", 9874.0, 1024.0, 65535.0),
            ]
            device = FakeDevice(name, "MxDeviceAudioEffect", parameters)
        else:
            device = FakeDevice(name, "InstrumentGroupDevice")
        self._song.view.selected_track.devices.append(device)


class FakeAppView:
    def __init__(self):
        self.focused_document_view = "Session"

    def show_view(self, name):
        if name not in ("Arranger", "Session", "Browser", "Detail", "Detail/Clip"):
            raise RuntimeError(f"Unknown view: {name}")
        if name in ("Arranger", "Session"):
            self.focused_document_view = name


class FakeApplication:
    def __init__(self, major=12, minor=2, bugfix=5, browser=None):
        self._version = (major, minor, bugfix)
        self.browser = browser
        self.view = FakeAppView()

    def get_major_version(self):
        return self._version[0]

    def get_minor_version(self):
        return self._version[1]

    def get_bugfix_version(self):
        return self._version[2]


def _all_devices(devices):
    for device in devices:
        yield device
        for chain in getattr(device, "chains", ()):
            yield from _all_devices(chain.devices)


def fake_live_module():
    """Stand-in del módulo `Live` con lo que se inyecta a los handlers."""
    return SimpleNamespace(
        Clip=SimpleNamespace(Clip=FakeClip, MidiNoteSpecification=FakeNoteSpec),
        Track=SimpleNamespace(Track=FakeTrack),
        ClipSlot=SimpleNamespace(ClipSlot=FakeClipSlot),
        RackDevice=SimpleNamespace(RackDevice=FakeDrumRack),
    )
