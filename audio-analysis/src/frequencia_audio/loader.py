"""Carga de audio: soundfile para WAV/FLAC/OGG/AIFF, FFmpeg para el resto (mp3, m4a...)."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf


class InputError(Exception):
    """El archivo no existe, no se puede decodificar o no tiene audio."""


@dataclass(frozen=True)
class Audio:
    """Muestras float64 con forma (n, canales) en -1..1."""

    samples: np.ndarray
    sample_rate: int
    bit_depth: int | None = None
    subtype: str | None = None
    codec: str | None = None


def load_audio(path: str) -> Audio:
    file = Path(path)
    if not file.is_file():
        raise InputError(f"file not found: {path}")
    try:
        data, rate = sf.read(str(file), dtype="float64", always_2d=True)
        info = sf.info(str(file))
        bit_depth, subtype, codec = _BIT_DEPTHS.get(info.subtype), info.subtype, _codec(info)
    except (sf.LibsndfileError, RuntimeError):
        data, rate = _decode_with_ffmpeg(file)
        bit_depth, subtype, codec = None, None, file.suffix.lstrip(".").lower() or None
        codec = _EXTENSION_CODECS.get(codec or "", codec)
    if data.shape[0] == 0:
        raise InputError(f"no audio in file: {path}")
    return Audio(
        samples=data, sample_rate=int(rate), bit_depth=bit_depth, subtype=subtype, codec=codec
    )


_BIT_DEPTHS = {
    "PCM_S8": 8,
    "PCM_U8": 8,
    "PCM_16": 16,
    "PCM_24": 24,
    "PCM_32": 32,
    "FLOAT": 32,
    "DOUBLE": 64,
}
_EXTENSION_CODECS = {"m4a": "aac", "aac": "aac", "mp3": "mp3", "wma": "wma"}


def _codec(info: sf._SoundFileInfo) -> str:
    """Códec legible: pcm, pcm_float, flac, vorbis, opus, mp3..."""
    subtype = info.subtype
    if info.format == "FLAC":
        return "flac"
    if subtype == "VORBIS":
        return "vorbis"
    if subtype == "OPUS":
        return "opus"
    if subtype.startswith("MPEG"):
        return "mp3"
    if subtype in ("FLOAT", "DOUBLE"):
        return "pcm_float"
    if subtype.startswith("PCM"):
        return "pcm"
    return subtype.lower()


def _decode_with_ffmpeg(file: Path) -> tuple[np.ndarray, int]:
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise InputError(
            f"cannot read {file.name} directly and FFmpeg is not installed "
            "(needed for formats other than WAV/FLAC/OGG/AIFF)"
        )
    with tempfile.TemporaryDirectory(prefix="frequencia-audio-") as scratch:
        decoded = Path(scratch) / "decoded.wav"
        result = subprocess.run(
            [ffmpeg, "-v", "error", "-y", "-i", str(file), "-c:a", "pcm_f32le", str(decoded)],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0 or not decoded.is_file():
            detail = result.stderr.strip().splitlines()[-1:] or ["unknown error"]
            raise InputError(f"cannot decode {file.name}: {detail[0]}")
        try:
            data, rate = sf.read(str(decoded), dtype="float64", always_2d=True)
        except (sf.LibsndfileError, RuntimeError) as error:
            raise InputError(f"cannot decode {file.name}: {error}") from error
    return data, int(rate)
