from .. import protocol
from ..dispatcher import Command
from ..protocol import NOT_FOUND, ProtocolError
from ..version import SCRIPT_VERSION
from .lookup import color_hex, get_scene, index_of, same_live_object, track_type


def hello(ctx, params):
    # El token (si viene) ya lo verificó el servidor antes de despachar.
    app = ctx.app
    return {
        "live_version": {
            "major": app.get_major_version(),
            "minor": app.get_minor_version(),
            "bugfix": app.get_bugfix_version(),
        },
        "script_version": SCRIPT_VERSION,
        "protocol_version": protocol.PROTOCOL_VERSION,
        "capabilities": ctx.capabilities,
        "commands": ctx.command_names,
    }


def _devices(track):
    return [{"name": device.name, "class_name": device.class_name} for device in track.devices]


def _group_index(track, tracks):
    if not getattr(track, "is_grouped", False):
        return None
    return index_of(tracks, track.group_track)


def _track_summary(index, track, tracks):
    return {
        "index": index,
        "name": track.name,
        "type": track_type(track),
        "color": color_hex(track),
        "group_index": _group_index(track, tracks),
        "mute": bool(track.mute),
        "solo": bool(track.solo),
        "arm": bool(track.arm) if track.can_be_armed else None,
        "devices": _devices(track),
    }


def _return_summary(index, track):
    return {
        "index": index,
        "name": track.name,
        "color": color_hex(track),
        "mute": bool(track.mute),
        "solo": bool(track.solo),
        "devices": _devices(track),
    }


def _selected_track(song, tracks, return_tracks):
    selected = song.view.selected_track
    if selected is None:
        return None
    index = index_of(tracks, selected)
    if index is not None:
        return {"kind": "track", "index": index}
    index = index_of(return_tracks, selected)
    if index is not None:
        return {"kind": "return", "index": index}
    if same_live_object(selected, song.master_track):
        return {"kind": "master", "index": None}
    return None


def get_session_info(ctx, params):
    song = ctx.song
    tracks = list(song.tracks)
    return_tracks = list(song.return_tracks)
    return {
        "tempo": song.tempo,
        "time_signature": {
            "numerator": song.signature_numerator,
            "denominator": song.signature_denominator,
        },
        "is_playing": bool(song.is_playing),
        "tracks": [_track_summary(i, t, tracks) for i, t in enumerate(tracks)],
        "return_tracks": [_return_summary(i, t) for i, t in enumerate(return_tracks)],
        "scenes": [{"index": i, "name": scene.name} for i, scene in enumerate(song.scenes)],
        "selected_track": _selected_track(song, tracks, return_tracks),
    }


def set_tempo(ctx, params):
    song = ctx.song
    song.tempo = params["tempo"]
    return {"tempo": song.tempo}


def set_time_signature(ctx, params):
    song = ctx.song
    song.signature_numerator = params["numerator"]
    song.signature_denominator = params["denominator"]
    return {"numerator": song.signature_numerator, "denominator": song.signature_denominator}


def set_playback(ctx, params):
    # is_playing se actualiza en el ciclo siguiente de Live: se devuelve lo pedido.
    # Live 12.4.1 arranca desde el marcador de inicio aunque current_song_time diga otra cosa
    # (también con continue_playing): para tocar desde un compás, se arranca y después se mueve
    # la posición (set_arrangement time), que salta enseguida (medido con live:check).
    if params["playing"]:
        ctx.song.start_playing()
    else:
        ctx.song.stop_playing()
    return {"playing": params["playing"]}


def create_scene(ctx, params):
    song = ctx.song
    index = params.get("index", -1)
    count = len(song.scenes)
    if index > count:
        raise ProtocolError(NOT_FOUND, f"index must be -1 or 0..{count}, got {index}")
    song.create_scene(index)
    scene_index = count if index == -1 else index
    scene = song.scenes[scene_index]
    if "name" in params:
        scene.name = params["name"]
    return {"scene_index": scene_index, "name": scene.name}


def fire_scene(ctx, params):
    get_scene(ctx.song, params["scene_index"]).fire()
    return {"scene_index": params["scene_index"]}


def undo(ctx, params):
    song = ctx.song
    if not song.can_undo:
        return {"undone": False}
    song.undo()
    return {"undone": True}


COMMANDS = (
    Command("hello", hello, undoable=False),
    Command("get_session_info", get_session_info, undoable=False),
    Command("set_tempo", set_tempo, undoable=True),
    Command("set_time_signature", set_time_signature, undoable=True),
    Command("create_scene", create_scene, undoable=True),
    # El transporte y lanzar clips o escenas no entran en el historial de undo de Live.
    Command("set_playback", set_playback, undoable=False),
    Command("fire_scene", fire_scene, undoable=False),
    # undo modifica el set, pero no puede envolverse en su propio paso de undo.
    Command("undo", undo, undoable=False),
)
