from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from conftest import SAMPLE_RATE, SEED, click_track, sine

from frequencia_audio.cli import main


def stereo(left: np.ndarray, right: np.ndarray) -> np.ndarray:
    return np.stack([left, right], axis=1)


class TestLoudness:
    def test_full_scale_997hz_in_one_channel_reads_minus_3_lufs(self, write_wav, analyze):
        tone = sine(997, 5)
        path = write_wav("tone.wav", stereo(tone, np.zeros_like(tone)))
        code, report, _ = analyze(path)
        assert code == 0
        assert report["ok"] is True
        assert report["channels"] == 2
        assert report["metrics"]["integrated_lufs"] == pytest.approx(-3.0, abs=0.1)

    def test_full_scale_997hz_in_both_channels_reads_about_0_lufs(self, write_wav, analyze):
        tone = sine(997, 5)
        code, report, _ = analyze(write_wav("both.wav", stereo(tone, tone)))
        assert code == 0
        assert report["metrics"]["integrated_lufs"] == pytest.approx(0.0, abs=0.1)

    def test_steady_tone_has_no_loudness_range(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("steady.wav", sine(997, 8, 0.5)))
        assert report["metrics"]["loudness_range_lu"] == pytest.approx(0.0, abs=0.2)

    def test_loud_and_quiet_sections_give_a_loudness_range(self, write_wav, analyze):
        loud, quiet = sine(997, 8, 0.5), sine(997, 8, 0.05)
        _, report, _ = analyze(write_wav("range.wav", np.concatenate([loud, quiet])))
        assert report["metrics"]["loudness_range_lu"] == pytest.approx(20.0, abs=3.0)


class TestLufsCheck:
    """“-14 LUFS ±0.5” pasa y falla en los fixtures correctos."""

    def test_passes_on_a_bounce_at_target(self, write_wav, analyze):
        # Mono: LUFS ≈ -3.05 + 20·log10(amplitude). Amplitud para -14 LUFS.
        path = write_wav("at_target.wav", sine(997, 6, 10 ** (-10.95 / 20)))
        code, report, _ = analyze(path, "--target-lufs", "-14", "--lufs-tolerance", "0.5")
        assert code == 0
        assert report["passed"] is True
        assert report["failed_checks"] == []
        assert report["metrics"]["integrated_lufs"] == pytest.approx(-14.0, abs=0.5)
        assert report["checks"] == [
            {
                "name": "target_lufs",
                "passed": True,
                "actual": report["metrics"]["integrated_lufs"],
                "expected": -14.0,
                "tolerance": 0.5,
            }
        ]

    def test_fails_on_a_louder_bounce_and_names_the_check(self, write_wav, analyze):
        path = write_wav("loud.wav", sine(997, 6, 0.5))  # ≈ -9 LUFS
        code, report, err = analyze(path, "--target-lufs", "-14", "--lufs-tolerance", "0.5")
        assert code == 1
        assert report["passed"] is False
        assert report["failed_checks"] == ["target_lufs"]
        assert "target_lufs" in err

    def test_tolerance_defaults_to_half_a_lu(self, write_wav, analyze):
        path = write_wav("off.wav", sine(997, 6, 10 ** (-9.95 / 20)))  # ≈ -13 LUFS
        code, report, _ = analyze(path, "--target-lufs", "-14")
        assert code == 1
        assert report["checks"][0]["tolerance"] == 0.5

    def test_wider_tolerance_accepts_the_same_bounce(self, write_wav, analyze):
        path = write_wav("off.wav", sine(997, 6, 10 ** (-9.95 / 20)))
        code, report, _ = analyze(path, "--target-lufs", "-14", "--lufs-tolerance", "1.5")
        assert code == 0
        assert report["passed"] is True

    def test_silence_fails_a_lufs_check(self, write_wav, analyze):
        path = write_wav("silence.wav", np.zeros((SAMPLE_RATE * 2, 2)))
        code, report, _ = analyze(path, "--target-lufs", "-14")
        assert code == 1
        assert report["metrics"]["integrated_lufs"] is None
        assert report["failed_checks"] == ["target_lufs"]


class TestPeaksAndClipping:
    def test_clipped_signal_reports_clipped_samples(self, write_wav, analyze):
        clipped = np.clip(sine(220, 2, 2.0), -1.0, 1.0)
        code, report, _ = analyze(write_wav("clipped.wav", clipped))
        metrics = report["metrics"]
        assert code == 0
        assert metrics["clipped_samples"] > 1000
        assert metrics["clipped_samples"] == int(np.sum(np.abs(clipped) >= 0.9999))
        assert metrics["sample_peak_dbfs"] == pytest.approx(0.0, abs=0.01)

    def test_clean_signal_has_no_clipped_samples(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("clean.wav", sine(220, 2, 0.5)))
        assert report["metrics"]["clipped_samples"] == 0
        assert report["metrics"]["sample_peak_dbfs"] == pytest.approx(-6.02, abs=0.01)

    def test_true_peak_catches_inter_sample_peaks(self, write_wav, analyze):
        # Seno a fs/4 con fase de 45°: todas las muestras en ±0.7071, el pico real es 1.0.
        n = np.arange(SAMPLE_RATE)
        data = np.sin(2 * np.pi * n / 4 + np.pi / 4)
        _, report, _ = analyze(write_wav("isp.wav", data))
        metrics = report["metrics"]
        assert metrics["sample_peak_dbfs"] == pytest.approx(-3.01, abs=0.05)
        assert metrics["true_peak_dbtp"] == pytest.approx(0.0, abs=0.3)

    def test_max_true_peak_check_passes_and_fails(self, write_wav, analyze):
        path = write_wav("peak.wav", sine(440, 2, 0.5))  # ≈ -6 dBTP
        code, report, _ = analyze(path, "--max-true-peak", "-1")
        assert code == 0
        assert report["checks"][0]["name"] == "max_true_peak"
        code, report, err = analyze(path, "--max-true-peak", "-9")
        assert code == 1
        assert report["failed_checks"] == ["max_true_peak"]
        assert "max_true_peak" in err

    def test_every_failed_check_is_listed(self, write_wav, analyze):
        path = write_wav("hot.wav", np.clip(sine(220, 6, 2.0), -1, 1))
        code, report, _ = analyze(path, "--target-lufs", "-14", "--max-true-peak", "-1")
        assert code == 1
        assert report["failed_checks"] == ["target_lufs", "max_true_peak"]


class TestStereoAndBalance:
    def test_dc_offset(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("dc.wav", sine(220, 2, 0.3) + 0.1))
        assert report["metrics"]["dc_offset"] == pytest.approx(0.1, abs=0.001)

    def test_crest_factor_of_a_sine_is_3_db(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("sine.wav", sine(220, 2, 0.5)))
        assert report["metrics"]["crest_factor_db"] == pytest.approx(3.01, abs=0.05)

    def test_stereo_correlation_of_mono_in_phase_and_out_of_phase(self, write_wav, analyze):
        tone = sine(330, 2, 0.5)
        _, in_phase, _ = analyze(write_wav("a.wav", stereo(tone, tone)))
        _, out_of_phase, _ = analyze(write_wav("b.wav", stereo(tone, -tone)))
        _, mono, _ = analyze(write_wav("c.wav", tone))
        assert in_phase["metrics"]["stereo_correlation"] == pytest.approx(1.0, abs=0.001)
        assert out_of_phase["metrics"]["stereo_correlation"] == pytest.approx(-1.0, abs=0.001)
        assert mono["metrics"]["stereo_correlation"] == 1.0

    def test_seeded_noise_in_both_channels_is_uncorrelated(self, write_wav, analyze):
        rng = np.random.default_rng(SEED)
        noise = rng.standard_normal((SAMPLE_RATE * 3, 2)) * 0.1
        _, report, _ = analyze(write_wav("noise.wav", noise))
        assert abs(report["metrics"]["stereo_correlation"]) < 0.05

    @pytest.mark.parametrize(
        ("freq", "band"),
        [(40, "sub"), (120, "low"), (1000, "mid"), (4000, "high_mid"), (10000, "high")],
    )
    def test_band_energy_puts_a_tone_in_its_band(self, write_wav, analyze, freq, band):
        _, report, _ = analyze(write_wav("band.wav", sine(freq, 3, 0.5)))
        energy = report["metrics"]["band_energy"]
        assert list(energy) == ["sub", "low", "mid", "high_mid", "high"]
        assert energy[band] > 0.95
        assert sum(energy.values()) == pytest.approx(1.0, abs=0.001)


class TestTempoAndKey:
    @pytest.mark.parametrize("bpm", [120, 90, 140])
    def test_click_track_bpm(self, write_wav, analyze, bpm):
        _, report, _ = analyze(write_wav("clicks.wav", click_track(bpm, 20)))
        assert report["metrics"]["bpm"] == pytest.approx(bpm, abs=1.0)

    def test_bpm_is_null_for_a_steady_tone(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("tone.wav", sine(440, 4, 0.5)))
        assert report["metrics"]["bpm"] is None

    @pytest.mark.parametrize(
        ("notes", "expected"),
        [
            ([130.81, 164.81, 196.0, 261.63, 329.63, 392.0], "C major"),
            ([110.0, 130.81, 164.81, 220.0, 261.63, 329.63], "A minor"),
        ],
    )
    def test_key_of_a_sustained_triad(self, write_wav, analyze, notes, expected):
        chord = sum(sine(freq, 4, 0.15) for freq in notes)
        _, report, _ = analyze(write_wav("chord.wav", chord))
        assert report["metrics"]["key"]["key"] == expected


class TestBadInput:
    def test_missing_file_exits_2_with_a_structured_error(self, tmp_path, analyze):
        code, report, err = analyze(str(tmp_path / "nope.wav"))
        assert code == 2
        assert report["ok"] is False
        assert report["error"]["code"] == "BAD_INPUT"
        assert "file not found" in report["error"]["message"]
        assert "file not found" in err

    def test_garbage_file_exits_2(self, tmp_path, analyze):
        path = tmp_path / "garbage.wav"
        path.write_bytes(b"this is not audio")
        code, report, _ = analyze(str(path))
        assert code == 2
        assert report["ok"] is False

    def test_empty_wav_exits_2(self, write_wav, analyze):
        code, report, _ = analyze(write_wav("empty.wav", np.zeros((0, 2))))
        assert code == 2
        assert "no audio" in report["error"]["message"]

    def test_missing_argument_exits_2(self, capsys):
        assert main([]) == 2
        assert "usage:" in capsys.readouterr().err

    def test_a_bad_input_does_not_hide_behind_a_check(self, tmp_path, analyze):
        code, report, _ = analyze(str(tmp_path / "nope.wav"), "--target-lufs", "-14")
        assert code == 2
        assert "checks" not in report


class TestFormatsAndOutput:
    @pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="FFmpeg not installed")
    def test_non_wav_input_is_decoded_with_ffmpeg(self, write_wav, tmp_path, analyze):
        wav = write_wav("source.wav", sine(997, 4, 0.5), subtype="PCM_16")
        mp3 = tmp_path / "source.mp3"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", wav, str(mp3)], check=True, capture_output=True
        )
        code, report, _ = analyze(str(mp3))
        assert code == 0
        assert report["metrics"]["integrated_lufs"] == pytest.approx(-9.07, abs=0.5)

    def test_text_output_without_json(self, write_wav, capsys):
        code = main([write_wav("t.wav", sine(440, 2, 0.5)), "--target-lufs", "-30"])
        out = capsys.readouterr().out
        assert code == 1
        assert "integrated_lufs:" in out
        assert "[FAIL] target_lufs" in out

    def test_same_audio_gives_identical_json(self, write_wav, analyze):
        path = write_wav("x.wav", click_track(120, 6))
        assert analyze(path)[1] == analyze(path)[1]

    def test_runs_as_a_module_with_json_on_stdout(self, write_wav):
        path = write_wav("m.wav", sine(997, 3, 0.5))
        result = subprocess.run(
            [sys.executable, "-m", "frequencia_audio", path, "--json"],
            env={**os.environ, "PYTHONPATH": str(Path(__file__).parents[1] / "src")},
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0
        assert json.loads(result.stdout)["ok"] is True
