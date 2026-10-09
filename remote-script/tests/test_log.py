import threading

from FrequencIA.log import create_logger


def test_logs_to_rotating_file_and_to_live_only_from_main_thread(tmp_path):
    live_messages = []
    logger = create_logger(str(tmp_path / "logs"), live_messages.append)
    try:
        logger.info("from main")
        worker = threading.Thread(target=lambda: logger.info("from worker"))
        worker.start()
        worker.join()
        content = (tmp_path / "logs" / "frequencia.log").read_text(encoding="utf-8")
        assert "from main" in content
        assert "from worker" in content
        assert len(live_messages) == 1
        assert "from main" in live_messages[0]
    finally:
        for handler in list(logger.handlers):
            handler.close()
            logger.removeHandler(handler)


def test_recreating_logger_does_not_duplicate_handlers(tmp_path):
    first = create_logger(str(tmp_path), lambda message: None)
    second = create_logger(str(tmp_path), lambda message: None)
    assert first is second
    assert len(second.handlers) == 2
    for handler in list(second.handlers):
        handler.close()
        second.removeHandler(handler)
