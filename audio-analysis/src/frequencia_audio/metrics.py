"""MÃ©tricas de mezcla. Todo determinÃ­stico: mismo audio, mismos nÃºmeros."""

from __future__ import annotations

import math

import numpy as np
import pyloudnorm as pyln
from scipy import signal

from .loader import Audio

# Techo de anÃ¡lisis para BPM y tonalidad (segundos): mÃ¡s no mejora la estimaciÃ³n.
MAX_RHYTHM_SECONDS = 180.0
CLIP_THRESHOLD = 0.9999
# Autocorrelación mínima (0..1) del flujo espectral para afirmar que hay un pulso.
MIN_PULSE_STRENGTH = 0.15
BANDS: dict[str, tuple[float, float]] = {
    "sub": (20.0, 60.0),
    "low": (60.0, 250.0),
    "mid": (250.0, 2000.0),
    "high_mid": (2000.0, 6000.0),
    "high": (6000.0, 20000.0),
}
KEY_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
# Perfiles de Krumhansl-Kessler.
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def _num(value: float, digits: int = 2) -> float | None:
    """Redondea; infinitos y NaN (silencio) pasan a None para que el JSON sea vÃ¡lido."""
    if not math.isfinite(value):
        return None
    return round(float(value), digits)


def _optional(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else _num(value, digits)


def _db(ratio: float) -> float:
    return 20.0 * math.log10(ratio) if ratio > 0 else -math.inf


def integrated_lufs(audio: Audio) -> float:
    meter = pyln.Meter(audio.sample_rate)
    samples = audio.samples
    if samples.shape[0] < int(0.4 * audio.sample_rate):
        # Menos de un bloque de 400 ms: rellenar con silencio, no cambia la energÃ­a.
        pad = int(0.4 * audio.sample_rate) - samples.shape[0]
        samples = np.pad(samples, ((0, pad), (0, 0)))
    with np.errstate(divide="ignore"):
        return float(meter.integrated_loudness(samples))


def loudness_range(audio: Audio) -> float:
    """LRA (EBU Tech 3342): percentil 95 - 10 de la sonoridad de corto plazo (3 s)."""
    rate = audio.sample_rate
    window = 3 * rate
    if audio.samples.shape[0] < window:
        return 0.0
    meter = pyln.Meter(rate)
    filtered = audio.samples
    for stage in meter._filters.values():  # noqa: SLF001 - K-weighting de pyloudnorm
        filtered = stage.apply_filter(filtered)
    gains = np.array([1.0, 1.0, 1.0, 1.41, 1.41])[: filtered.shape[1]]
    power = (filtered**2 * gains).sum(axis=1)
    cumulative = np.concatenate([[0.0], np.cumsum(power)])
    starts = np.arange(0, power.shape[0] - window + 1, rate // 10)
    mean_square = (cumulative[starts + window] - cumulative[starts]) / window
    with np.errstate(divide="ignore"):
        loudness = -0.691 + 10 * np.log10(mean_square)
    loudness = loudness[loudness > -70.0]
    if loudness.size == 0:
        return 0.0
    relative_gate = -0.691 + 10 * math.log10(np.mean(10 ** ((loudness + 0.691) / 10))) - 20.0
    loudness = loudness[loudness > relative_gate]
    if loudness.size < 2:
        return 0.0
    return float(np.percentile(loudness, 95) - np.percentile(loudness, 10))


def true_peak_dbtp(audio: Audio) -> float:
    oversampled = signal.resample_poly(audio.samples, 4, 1, axis=0)
    return _db(float(np.max(np.abs(oversampled))))


def stereo_correlation(samples: np.ndarray) -> float | None:
    if samples.shape[1] < 2:
        return 1.0
    left, right = samples[:, 0], samples[:, 1]
    if np.std(left) == 0 or np.std(right) == 0:
        return None
    return float(np.corrcoef(left, right)[0, 1])


# Caída (LU) que se informa cuando la suma mono es silencio exacto (fase invertida total).
MAX_MONO_DROP_LU = 100.0


def mono_compatibility_lu(audio: Audio) -> float | None:
    """LU que pierde la suma mono respecto del estéreo (positivo = pérdida; mono = 0)."""
    if audio.samples.shape[1] < 2:
        return 0.0
    stereo = Audio(samples=audio.samples[:, :2], sample_rate=audio.sample_rate)
    stereo_lufs = integrated_lufs(stereo)
    if not math.isfinite(stereo_lufs):
        return None
    mono = stereo.samples.mean(axis=1, keepdims=True)
    mono_lufs = integrated_lufs(
        Audio(samples=np.hstack([mono, mono]), sample_rate=stereo.sample_rate)
    )
    if not math.isfinite(mono_lufs):
        return MAX_MONO_DROP_LU
    return min(stereo_lufs - mono_lufs, MAX_MONO_DROP_LU)


def lr_balance_db(samples: np.ndarray) -> float | None:
    """Nivel RMS del canal L menos el de R, en dB (mono = 0; un canal mudo = None)."""
    if samples.shape[1] < 2:
        return 0.0
    left = float(np.sqrt(np.mean(samples[:, 0] ** 2)))
    right = float(np.sqrt(np.mean(samples[:, 1] ** 2)))
    if left == 0 or right == 0:
        return None
    return _db(left / right)


def band_energy(audio: Audio) -> dict[str, float | None]:
    """FracciÃ³n de la energÃ­a en cada banda (suman 1)."""
    mono = audio.samples.mean(axis=1)
    nperseg = min(8192, mono.shape[0])
    freqs, power = signal.welch(mono, fs=audio.sample_rate, nperseg=nperseg)
    energy = {
        name: float(power[(freqs >= low) & (freqs < high)].sum())
        for name, (low, high) in BANDS.items()
    }
    total = sum(energy.values())
    if total <= 0:
        return dict.fromkeys(BANDS)
    return {name: _num(value / total, 4) for name, value in energy.items()}


def estimate_bpm(audio: Audio) -> float | None:
    rate = audio.sample_rate
    mono = audio.samples.mean(axis=1)[: int(MAX_RHYTHM_SECONDS * rate)]
    if mono.shape[0] < 2 * rate or np.max(np.abs(mono)) == 0:
        return None
    hop = 128
    _, _, spectrum = signal.stft(mono, fs=rate, nperseg=1024, noverlap=1024 - hop, padded=False)
    magnitude = np.log1p(100 * np.abs(spectrum))
    flux = np.maximum(np.diff(magnitude, axis=1), 0).sum(axis=0)
    flux = flux - flux.mean()
    if not np.any(flux > 0):
        return None
    size = flux.shape[0]
    spectrum_fft = np.fft.rfft(flux, 2 * size)
    acf = np.fft.irfft(spectrum_fft * np.conj(spectrum_fft))[:size]
    acf = acf / (acf[0] if acf[0] > 0 else 1.0)
    frames_per_second = rate / hop
    low_lag = int(frames_per_second * 60 / 200)
    high_lag = min(int(frames_per_second * 60 / 60), size - 2)
    if high_lag <= low_lag + 2:
        return None
    lags = np.arange(low_lag, high_lag + 1)
    bpm_of_lag = 60.0 * frames_per_second / lags
    # Prior suave hacia ~120 BPM para no elegir la mitad o el doble del tempo.
    prior = np.exp(-0.5 * (np.log2(bpm_of_lag / 120.0) / 1.0) ** 2)
    best = int(lags[np.argmax(acf[lags] * prior)])
    if acf[best] < MIN_PULSE_STRENGTH:
        return None  # sin pulso: tono sostenido, ruido estacionario
    # InterpolaciÃ³n parabÃ³lica del pico.
    before, here, after = acf[best - 1], acf[best], acf[best + 1]
    denominator = before - 2 * here + after
    shift = 0.5 * (before - after) / denominator if denominator != 0 else 0.0
    return float(60.0 * frames_per_second / (best + shift))


def estimate_key(audio: Audio) -> dict[str, float | str] | None:
    rate = audio.sample_rate
    mono = audio.samples.mean(axis=1)[: int(MAX_RHYTHM_SECONDS * rate)]
    if mono.shape[0] < rate or np.max(np.abs(mono)) == 0:
        return None
    nperseg = 16384
    freqs, _, spectrum = signal.stft(
        mono, fs=rate, nperseg=nperseg, noverlap=nperseg // 2, padded=False
    )
    power = (np.abs(spectrum) ** 2).mean(axis=1)
    usable = (freqs >= 65.0) & (freqs <= 2100.0)
    pitch_class = np.round(12 * np.log2(freqs[usable] / 440.0)).astype(int) + 9
    chroma = np.zeros(12)
    np.add.at(chroma, pitch_class % 12, power[usable])
    if chroma.sum() == 0:
        return None
    best: tuple[float, str] | None = None
    for tonic in range(12):
        for mode, profile in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
            score = float(np.corrcoef(chroma, np.roll(profile, tonic))[0, 1])
            if best is None or score > best[0]:
                best = (score, f"{KEY_NAMES[tonic]} {mode}")
    assert best is not None
    return {"key": best[1], "confidence": round(best[0], 3)}


def analyze_metrics(audio: Audio) -> dict[str, object]:
    samples = audio.samples
    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples**2)))
    return {
        "integrated_lufs": _num(integrated_lufs(audio)),
        "loudness_range_lu": _num(loudness_range(audio)),
        "true_peak_dbtp": _num(true_peak_dbtp(audio)),
        "sample_peak_dbfs": _num(_db(peak)),
        "clipped_samples": int(np.sum(np.abs(samples) >= CLIP_THRESHOLD)),
        "dc_offset": _num(float(np.max(np.abs(samples.mean(axis=0)))), 6),
        "crest_factor_db": _num(_db(peak / rms) if rms > 0 else math.inf),
        "stereo_correlation": _optional(stereo_correlation(samples), 3),
        "mono_compatibility": _optional(mono_compatibility_lu(audio)),
        "lr_balance_db": _optional(lr_balance_db(samples)),
        "band_energy": band_energy(audio),
        "bpm": _optional(estimate_bpm(audio), 1),
        "key": estimate_key(audio),
    }
