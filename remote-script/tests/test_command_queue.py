import threading

from FrequencIA import protocol
from FrequencIA.command_queue import CommandQueue


def _request(request_id="r1"):
    return {"v": 1, "id": request_id, "cmd": "probe", "params": {}}


def _echo(request):
    return protocol.ok_response(request["id"], request["id"])


class FakeClock:
    def __init__(self, step):
        self.now = 0.0
        self.step = step

    def __call__(self):
        self.now += self.step
        return self.now


def test_submit_blocks_until_main_thread_drains():
    queue = CommandQueue(_echo, timeout_seconds=5)
    responses = []
    worker = threading.Thread(target=lambda: responses.append(queue.submit(_request())))
    worker.start()
    while queue.pending_count() == 0:
        pass
    queue.drain()
    worker.join(timeout=5)
    assert responses == [protocol.ok_response("r1", "r1")]


def test_drain_executes_in_arrival_order():
    executed = []
    queue = CommandQueue(lambda r: executed.append(r["id"]) or _echo(r))
    jobs = [queue.enqueue(_request(f"r{i}")) for i in range(3)]
    queue.drain()
    assert executed == ["r0", "r1", "r2"]
    assert [queue.wait(job)["result"] for job in jobs] == ["r0", "r1", "r2"]


def test_pending_job_that_times_out_is_never_executed():
    executed = []
    queue = CommandQueue(lambda r: executed.append(r) or _echo(r), timeout_seconds=0.01)
    response = queue.wait(queue.enqueue(_request()))
    assert response["error"]["code"] == protocol.TIMEOUT
    assert "not executed" in response["error"]["message"]
    queue.drain()
    assert executed == []


def test_timeout_while_running_says_it_may_still_complete():
    release = threading.Event()
    started = threading.Event()

    def slow(request):
        started.set()
        release.wait(5)
        return _echo(request)

    queue = CommandQueue(slow, timeout_seconds=0.05)
    job = queue.enqueue(_request())
    main_thread = threading.Thread(target=queue.drain)
    main_thread.start()
    started.wait(5)
    response = queue.wait(job)
    release.set()
    main_thread.join(5)
    assert response["error"]["code"] == protocol.TIMEOUT
    assert "may still complete" in response["error"]["message"]


def test_drain_stops_starting_jobs_after_budget():
    executed = []
    queue = CommandQueue(lambda r: executed.append(r["id"]) or _echo(r), clock=FakeClock(0.03))
    for i in range(5):
        queue.enqueue(_request(f"r{i}"))
    queue.drain(budget_seconds=0.05)
    assert 0 < len(executed) < 5
    queue.drain(budget_seconds=10)
    assert executed == [f"r{i}" for i in range(5)]


def test_execute_exception_becomes_internal_error():
    def broken(request):
        raise RuntimeError("boom")

    queue = CommandQueue(broken)
    job = queue.enqueue(_request())
    queue.drain()
    assert queue.wait(job)["error"]["code"] == protocol.INTERNAL


def test_close_fails_pending_jobs_immediately():
    queue = CommandQueue(_echo, timeout_seconds=30)
    job = queue.enqueue(_request())
    queue.close()
    response = queue.wait(job)
    assert response["error"]["code"] == protocol.INTERNAL
    assert "shutting down" in response["error"]["message"]
