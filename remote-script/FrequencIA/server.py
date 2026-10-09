"""Servidor TCP JSON-lines en 127.0.0.1. Nunca toca el LOM: delega en `submit`."""

import contextlib
import hmac
import os
import socket
import threading

from . import protocol

HOST = "127.0.0.1"
MAX_LINE_BYTES = 1024 * 1024
DEFAULT_MAX_CLIENTS = 8
_ACCEPT_POLL_SECONDS = 0.5
_RECV_BYTES = 65536
_UNAUTHORIZED_MESSAGE = "send hello with a valid token first"


class _Session:
    def __init__(self, authenticated):
        self.authenticated = authenticated


class Server:
    def __init__(self, port, token, submit, logger, max_clients=DEFAULT_MAX_CLIENTS):
        self.host = HOST
        self.port = port
        self._token = token
        self._submit = submit
        self._logger = logger
        self._max_clients = max_clients
        self._clients = set()
        self._lock = threading.Lock()
        self._stopped = threading.Event()
        self._listener = None
        self._accept_thread = None

    def start(self):
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if os.name != "nt":
                # En Windows SO_REUSEADDR deja que otro proceso use el mismo puerto: solo en Unix.
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind((self.host, self.port))
            listener.listen(self._max_clients)
        except OSError:
            listener.close()
            raise
        listener.settimeout(_ACCEPT_POLL_SECONDS)
        self._listener = listener
        self.port = listener.getsockname()[1]
        self._accept_thread = _spawn(self._accept_loop, "frequencia-accept")

    def stop(self):
        self._stopped.set()
        if self._listener is not None:
            # En Linux/macOS close() no despierta a un accept() bloqueado en otro thread y el
            # puerto seguiría escuchando: shutdown() sí lo despierta (en Windows no hace falta).
            with contextlib.suppress(OSError):
                self._listener.shutdown(socket.SHUT_RDWR)
            self._listener.close()
        if self._accept_thread is not None:
            # Al volver de stop() el puerto está libre: Live puede recrear el script enseguida.
            self._accept_thread.join(_ACCEPT_POLL_SECONDS * 2)
        with self._lock:
            clients = list(self._clients)
            self._clients.clear()
        for conn in clients:
            _close_quietly(conn)

    def _accept_loop(self):
        while not self._stopped.is_set():
            try:
                conn, _ = self._listener.accept()
            except socket.timeout:
                continue
            except OSError:
                return  # listener cerrado por stop()
            conn.settimeout(None)
            with self._lock:
                accepted = len(self._clients) < self._max_clients and not self._stopped.is_set()
                if accepted:
                    self._clients.add(conn)
            if accepted:
                _spawn(self._serve, "frequencia-client", conn)
            else:
                self._send_quietly(conn, protocol.INTERNAL, "too many clients")
                _close_quietly(conn)

    def _serve(self, conn):
        session = _Session(authenticated=self._token is None)
        buffer = b""
        try:
            while True:
                chunk = conn.recv(_RECV_BYTES)
                if not chunk:
                    return
                buffer += chunk
                while b"\n" in buffer:
                    line, buffer = buffer.split(b"\n", 1)
                    if len(line) > MAX_LINE_BYTES:
                        self._send_quietly(conn, protocol.BAD_REQUEST, "line too long")
                        return
                    if line.strip() and not self._handle_line(conn, line, session):
                        return
                if len(buffer) > MAX_LINE_BYTES:
                    self._send_quietly(conn, protocol.BAD_REQUEST, "line too long")
                    return
        except OSError:
            return  # el cliente cortó, o stop() cerró el socket
        finally:
            with self._lock:
                self._clients.discard(conn)
            _close_quietly(conn)

    def _handle_line(self, conn, line, session):
        """Responde una línea. Devuelve False si hay que cerrar la conexión."""
        try:
            request = protocol.parse_request(line.decode("utf-8"))
        except UnicodeDecodeError:
            return self._reply_error(conn, session, None, protocol.BAD_REQUEST, "invalid UTF-8")
        except protocol.ProtocolError as error:
            return self._reply_error(conn, session, error.request_id, error.code, error.message)

        if not session.authenticated:
            if request["cmd"] != "hello" or not self._token_matches(request["params"].get("token")):
                self._send(conn, _unauthorized(request["id"]))
                return False
            session.authenticated = True
        self._send(conn, self._submit(request))
        return True

    def _reply_error(self, conn, session, request_id, code, message):
        if not session.authenticated:
            self._send(conn, _unauthorized(request_id))
            return False
        self._send(conn, protocol.error_response(request_id, code, message))
        return True

    def _token_matches(self, candidate):
        if not isinstance(candidate, str):
            return False
        return hmac.compare_digest(candidate.encode("utf-8"), self._token.encode("utf-8"))

    def _send(self, conn, message):
        try:
            data = protocol.encode(message)
        except (TypeError, ValueError) as error:
            self._logger.error("response is not JSON-serializable: %s", error)
            fallback = protocol.error_response(
                message.get("id"), protocol.INTERNAL, "result is not JSON-serializable"
            )
            data = protocol.encode(fallback)
        conn.sendall(data)

    def _send_quietly(self, conn, code, message):
        with contextlib.suppress(OSError):
            self._send(conn, protocol.error_response(None, code, message))


def _unauthorized(request_id):
    return protocol.error_response(request_id, protocol.UNAUTHORIZED, _UNAUTHORIZED_MESSAGE)


def _spawn(target, name, *args):
    thread = threading.Thread(target=target, name=name, args=args)
    thread.daemon = True
    thread.start()
    return thread


def _close_quietly(conn):
    with contextlib.suppress(OSError):
        conn.shutdown(socket.SHUT_RDWR)
    conn.close()
