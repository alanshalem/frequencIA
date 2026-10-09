"""Cola entre los threads de socket y el main thread de Live.

El LOM no es thread-safe: los threads de socket solo encolan y esperan; el main thread
(vía `drain`, llamado desde `update_display`) ejecuta los comandos en orden de llegada.
"""

import queue
import threading
import time

from . import protocol

DEFAULT_TIMEOUT_SECONDS = 10.0
# Tiempo máximo por tick para empezar comandos nuevos, para no trabar la UI de Live.
DEFAULT_BUDGET_SECONDS = 0.05

_PENDING = "pending"
_RUNNING = "running"
_DONE = "done"
_CANCELLED = "cancelled"


class Job:
    def __init__(self, request):
        self.request = request
        self.response = None
        self.state = _PENDING
        self.done = threading.Event()


class CommandQueue:
    def __init__(self, execute, timeout_seconds=DEFAULT_TIMEOUT_SECONDS, clock=time.monotonic):
        self._execute = execute
        self._timeout = timeout_seconds
        self._clock = clock
        self._jobs = queue.Queue()
        self._lock = threading.Lock()

    def pending_count(self):
        return self._jobs.qsize()

    def submit(self, request):
        """Desde un thread de socket: encola y bloquea hasta la respuesta o el timeout."""
        return self.wait(self.enqueue(request))

    def enqueue(self, request):
        job = Job(request)
        self._jobs.put(job)
        return job

    def wait(self, job):
        if job.done.wait(self._timeout):
            return job.response
        with self._lock:
            if job.state == _DONE:
                return job.response
            if job.state == _PENDING:
                # Todavía no empezó: se cancela, así TIMEOUT garantiza que no se ejecutó.
                job.state = _CANCELLED
                message = "Live did not process the command in time; it was not executed"
            else:
                message = "Live is still executing the command; it may still complete"
        return protocol.error_response(job.request["id"], protocol.TIMEOUT, message)

    def drain(self, budget_seconds=DEFAULT_BUDGET_SECONDS):
        """Desde el main thread de Live: ejecuta hasta vaciar la cola o agotar el budget."""
        deadline = self._clock() + budget_seconds
        while True:
            job = self._next_job()
            if job is None:
                return
            with self._lock:
                if job.state != _PENDING:
                    continue
                job.state = _RUNNING
            self._finish(job, self._run(job.request))
            if self._clock() >= deadline:
                return

    def close(self):
        """Falla de inmediato los comandos pendientes (el script se está apagando)."""
        while True:
            job = self._next_job()
            if job is None:
                return
            with self._lock:
                if job.state != _PENDING:
                    continue
            response = protocol.error_response(
                job.request["id"], protocol.INTERNAL, "Remote Script is shutting down"
            )
            self._finish(job, response)

    def _next_job(self):
        try:
            return self._jobs.get_nowait()
        except queue.Empty:
            return None

    def _run(self, request):
        try:
            return self._execute(request)
        except Exception as error:
            # El dispatcher ya captura todo; esto es la última red para no romper el main thread.
            message = f"{type(error).__name__}: {error}"
            return protocol.error_response(request["id"], protocol.INTERNAL, message)

    def _finish(self, job, response):
        with self._lock:
            job.response = response
            job.state = _DONE
        job.done.set()
