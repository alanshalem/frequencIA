import json
import socket

import pytest

from FrequencIA import protocol
from FrequencIA.server import MAX_LINE_BYTES, Server
from tests.harness import NullLogger

TOKEN = "t" * 32


def _echo_submit(request):
    if request["cmd"] == "bad_result":
        return protocol.ok_response(request["id"], {"x": float("nan")})
    return protocol.ok_response(request["id"], {"cmd": request["cmd"]})


@pytest.fixture
def make_server():
    servers = []

    def factory(token=None, max_clients=8):
        server = Server(0, token, _echo_submit, NullLogger(), max_clients=max_clients)
        server.start()
        servers.append(server)
        return server

    yield factory
    for server in servers:
        server.stop()


class Client:
    def __init__(self, port):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.reader = self.sock.makefile("rb")

    def send_raw(self, data):
        self.sock.sendall(data)

    def send(self, cmd, params=None, request_id="c1"):
        message = {"v": 1, "id": request_id, "cmd": cmd, "params": params or {}}
        self.send_raw((json.dumps(message) + "\n").encode("utf-8"))

    def receive(self):
        line = self.reader.readline()
        return json.loads(line) if line else None

    def call(self, cmd, params=None, request_id="c1"):
        self.send(cmd, params, request_id)
        return self.receive()

    def close(self):
        self.reader.close()
        self.sock.close()


def test_round_trip(make_server):
    client = Client(make_server().port)
    assert client.call("hello") == protocol.ok_response("c1", {"cmd": "hello"})
    client.close()


def test_several_requests_in_one_packet_and_split_lines(make_server):
    client = Client(make_server().port)
    first = json.dumps({"v": 1, "id": "a", "cmd": "x", "params": {}})
    second = json.dumps({"v": 1, "id": "b", "cmd": "y", "params": {}})
    client.send_raw((first + "\n" + second[:10]).encode())
    client.send_raw((second[10:] + "\n").encode())
    assert [client.receive()["id"], client.receive()["id"]] == ["a", "b"]
    client.close()


def test_invalid_json_gets_bad_request_and_connection_stays_open(make_server):
    client = Client(make_server().port)
    client.send_raw(b"{nope\n")
    response = client.receive()
    assert response["id"] is None
    assert response["error"]["code"] == protocol.BAD_REQUEST
    assert client.call("hello")["ok"] is True
    client.close()


def test_invalid_utf8_gets_bad_request(make_server):
    client = Client(make_server().port)
    client.send_raw(b"\xff\xfe\n")
    assert client.receive()["error"]["code"] == protocol.BAD_REQUEST
    client.close()


def test_multiple_clients_at_once(make_server):
    server = make_server()
    clients = [Client(server.port) for _ in range(3)]
    for i, client in enumerate(clients):
        assert client.call("hello", request_id=f"c{i}")["id"] == f"c{i}"
    for client in clients:
        client.close()


def test_too_many_clients_are_rejected(make_server):
    server = make_server(max_clients=1)
    first = Client(server.port)
    assert first.call("hello")["ok"]
    second = Client(server.port)
    response = second.receive()
    assert response["error"]["code"] == protocol.INTERNAL
    assert "too many clients" in response["error"]["message"]
    assert second.receive() is None
    first.close()
    second.close()


def test_line_too_long_is_rejected_and_connection_closed(make_server):
    client = Client(make_server().port)
    client.send_raw(b"x" * (MAX_LINE_BYTES + 1))
    assert client.receive()["error"]["code"] == protocol.BAD_REQUEST
    assert client.receive() is None
    client.close()


def test_unserializable_result_becomes_internal_error(make_server):
    client = Client(make_server().port)
    response = client.call("bad_result")
    assert response["id"] == "c1"
    assert response["error"]["code"] == protocol.INTERNAL
    client.close()


@pytest.mark.parametrize(
    ("cmd", "params"),
    [
        ("get_session_info", {}),
        ("hello", {}),
        ("hello", {"token": "wrong"}),
    ],
)
def test_token_required_before_any_command(make_server, cmd, params):
    client = Client(make_server(token=TOKEN).port)
    response = client.call(cmd, params)
    assert response["error"]["code"] == protocol.UNAUTHORIZED
    assert client.receive() is None
    client.close()


def test_garbage_before_authentication_is_unauthorized(make_server):
    client = Client(make_server(token=TOKEN).port)
    client.send_raw(b"{nope\n")
    assert client.receive()["error"]["code"] == protocol.UNAUTHORIZED
    assert client.receive() is None
    client.close()


def test_hello_with_token_authenticates_the_connection(make_server):
    client = Client(make_server(token=TOKEN).port)
    assert client.call("hello", {"token": TOKEN})["ok"]
    assert client.call("get_session_info")["ok"]
    client.close()


def test_stop_closes_clients_and_listener(make_server):
    server = make_server()
    client = Client(server.port)
    assert client.call("hello")["ok"]
    server.stop()
    assert client.receive() is None
    client.close()
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", server.port), timeout=1)


def test_binds_only_to_loopback(make_server):
    assert make_server().host == "127.0.0.1"


def test_port_can_be_reused_right_after_stop(make_server):
    # Escenario real: el usuario desactiva y reactiva la Control Surface.
    first = make_server()
    port = first.port
    first.stop()
    second = Server(port, None, _echo_submit, NullLogger())
    second.start()
    try:
        client = Client(port)
        assert client.call("hello")["ok"]
        client.close()
    finally:
        second.stop()
