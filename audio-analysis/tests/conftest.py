"""Fixtures sintéticas determinísticas: mismo seed, mismos bytes."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from frequencia_audio.cli import main

SAMPLE_RATE = 44100
SEED = 1234


def sine(freq: float, seconds: float, amplitude: float = 1.0) -> np.ndarray:
    t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    return amplitude * np.sin(2 * np.pi * freq * t)


def click_track(bpm: float, seconds: float) -> np.ndarray:
    """Clicks de 5 ms (ruido seedeado con decaimiento) en cada pulso."""
    rng = np.random.default_rng(SEED)
    out = np.zeros(int(seconds * SAMPLE_RATE))
    burst = rng.standard_normal(int(0.005 * SAMPLE_RATE)) * np.exp(-np.linspace(0, 6, 220))
    step = 60.0 / bpm * SAMPLE_RATE
    for beat in range(int(seconds * bpm / 60)):
        start = round(beat * step)
        out[start : start + burst.shape[0]] += burst[: out.shape[0] - start]
    return 0.8 * out / np.max(np.abs(out))


@pytest.fixture
def write_wav(tmp_path: Path) -> Callable[..., str]:
    def write(name: str, data: np.ndarray, subtype: str = "FLOAT") -> str:
        path = tmp_path / name
        sf.write(str(path), data, SAMPLE_RATE, subtype=subtype)
        return str(path)

    return write


@pytest.fixture
def analyze(capsys: pytest.CaptureFixture[str]) -> Callable[..., tuple[int, dict, str]]:
    """Corre la CLI: devuelve (exit code, JSON de stdout, stderr)."""

    def run(*args: str) -> tuple[int, dict, str]:
        code = main([*args, "--json"])
        captured = capsys.readouterr()
        return code, json.loads(captured.out), captured.err

    return run
