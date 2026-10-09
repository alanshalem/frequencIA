from FrequencIA import protocol
from FrequencIA.dispatcher import Command
from tests.fakes import FakeSong
from tests.harness import call, call_error, make_dispatcher

SCHEMA = {
    "$defs": {
        "params": {
            "type": "object",
            "additionalProperties": False,
            "properties": {"n": {"type": "integer"}},
        },
        "result": {},
    }
}


def _dispatcher(handler, mutating=False, song=None):
    command = Command("probe", handler, mutating)
    return make_dispatcher(song=song, commands=[command], schemas={"probe": SCHEMA})


def test_returns_handler_result_with_request_id():
    dispatcher = _dispatcher(lambda ctx, params: {"n": params["n"]})
    response = call(dispatcher, "probe", {"n": 3})
    assert response == {"v": 1, "id": "t1", "ok": True, "result": {"n": 3}}


def test_passes_normalized_params_to_handler():
    seen = []
    dispatcher = _dispatcher(lambda ctx, params: seen.append(params["n"]))
    call(dispatcher, "probe", {"n": 2.0})
    assert seen == [2]
    assert isinstance(seen[0], int)


def test_unknown_command_is_not_found():
    error = call_error(_dispatcher(lambda ctx, params: None), "nope")
    assert error["code"] == protocol.NOT_FOUND
    assert "nope" in error["message"]


def test_invalid_params_are_bad_request_with_path():
    error = call_error(_dispatcher(lambda ctx, params: None), "probe", {"n": "x"})
    assert error == {
        "code": protocol.BAD_REQUEST,
        "message": "params.n: expected integer, got string",
    }


def test_command_without_schema_is_internal():
    command = Command("probe", lambda ctx, params: None, False)
    dispatcher = make_dispatcher(commands=[command], schemas={})
    assert call_error(dispatcher, "probe")["code"] == protocol.INTERNAL


def test_protocol_error_from_handler_is_returned():
    def handler(ctx, params):
        raise protocol.ProtocolError(protocol.NOT_FOUND, "track 9 does not exist")

    error = call_error(_dispatcher(handler), "probe")
    assert error == {"code": protocol.NOT_FOUND, "message": "track 9 does not exist"}


def test_unexpected_exception_is_internal_and_never_raises():
    def handler(ctx, params):
        raise RuntimeError("LOM exploded")

    error = call_error(_dispatcher(handler), "probe")
    assert error == {"code": protocol.INTERNAL, "message": "RuntimeError: LOM exploded"}


def test_mutating_command_runs_inside_one_undo_step():
    song = FakeSong()
    dispatcher = _dispatcher(lambda ctx, params: song.undo_log.append("work"), True, song)
    call(dispatcher, "probe")
    assert song.undo_log == ["begin", "work", "end"]


def test_undo_step_is_closed_even_when_handler_fails():
    song = FakeSong()

    def handler(ctx, params):
        raise RuntimeError("boom")

    call(_dispatcher(handler, True, song), "probe")
    assert song.undo_log == ["begin", "end"]


def test_read_only_command_does_not_open_undo_step():
    song = FakeSong()
    call(_dispatcher(lambda ctx, params: None, False, song), "probe")
    assert song.undo_log == []


def test_mutating_command_works_without_undo_api():
    class SongWithoutUndo:
        pass

    dispatcher = _dispatcher(lambda ctx, params: "done", True, SongWithoutUndo())
    assert call(dispatcher, "probe")["result"] == "done"
