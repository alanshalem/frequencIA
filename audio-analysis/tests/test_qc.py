"""S3: medidas de QC (mono, balance L/R, formato), analyze-batch y null-test."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest
from conftest import SAMPLE_RATE, SEED, sine

from frequencia_audio.cli import main


def stereo(left: np.ndarray, right: np.ndarray) -> np.ndarray:
    return np.stack([left, right], axis=1)


@pytest.fixture
def run(capsys: pytest.CaptureFixture[str]) -> Callable[..., tuple[int, dict, str]]:
    """Corre un subcomando con --json: (exit code, JSON de stdout, stderr)."""

    def go(*args: str) -> tuple[int, dict, str]:
        code = main([*args, "--json"])
        captured = capsys.readouterr()
        return code, json.loads(captured.out), captured.err

    return go


def noise(seconds: float = 3.0, channels: int = 2, scale: float = 0.1) -> np.ndarray:
    rng = np.random.default_rng(SEED)
    return rng.standard_normal((int(seconds * SAMPLE_RATE), channels)) * scale


class TestMonoCompatibility:
    def test_out_of_phase_stereo_has_a_very_large_mono_drop(self, write_wav, analyze):
        tone = sine(330, 3, 0.5)
        code, report, _ = analyze(write_wav("oop.wav", stereo(tone, -tone)))
        assert code == 0
        assert report["metrics"]["mono_compatibility"] >= 60.0

    def test_identical_channels_do_not_drop(self, write_wav, analyze):
        tone = sine(330, 3, 0.5)
        _, report, _ = analyze(write_wav("ip.wav", stereo(tone, tone)))
        assert report["metrics"]["mono_compatibility"] == pytest.approx(0.0, abs=0.05)

    def test_uncorrelated_noise_drops_3_lu(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("n.wav", noise()))
        assert report["metrics"]["mono_compatibility"] == pytest.approx(3.0, abs=0.2)

    def test_mono_file_has_zero_drop(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("m.wav", sine(330, 3, 0.5)))
        assert report["metrics"]["mono_compatibility"] == 0.0

    def test_silence_is_null(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("s.wav", np.zeros((SAMPLE_RATE * 2, 2))))
        assert report["metrics"]["mono_compatibility"] is None


class TestLrBalance:
    def test_one_db_louder_left_reads_plus_one(self, write_wav, analyze):
        tone = sine(997, 3, 0.4)
        _, report, _ = analyze(write_wav("l.wav", stereo(tone * 10 ** (1 / 20), tone)))
        assert report["metrics"]["lr_balance_db"] == pytest.approx(1.0, abs=0.05)

    def test_louder_right_is_negative(self, write_wav, analyze):
        tone = sine(997, 3, 0.4)
        _, report, _ = analyze(write_wav("r.wav", stereo(tone, tone * 10 ** (2 / 20))))
        assert report["metrics"]["lr_balance_db"] == pytest.approx(-2.0, abs=0.05)

    def test_centered_and_mono_read_zero(self, write_wav, analyze):
        tone = sine(997, 3, 0.4)
        _, both, _ = analyze(write_wav("c.wav", stereo(tone, tone)))
        _, mono, _ = analyze(write_wav("m.wav", tone))
        assert both["metrics"]["lr_balance_db"] == pytest.approx(0.0, abs=0.01)
        assert mono["metrics"]["lr_balance_db"] == 0.0

    def test_a_silent_channel_is_null(self, write_wav, analyze):
        tone = sine(997, 3, 0.4)
        _, report, _ = analyze(write_wav("one.wav", stereo(tone, np.zeros_like(tone))))
        assert report["metrics"]["lr_balance_db"] is None


class TestFormatFields:
    @pytest.mark.parametrize(
        ("subtype", "depth", "codec"),
        [("PCM_16", 16, "pcm"), ("PCM_24", 24, "pcm"), ("FLOAT", 32, "pcm_float")],
    )
    def test_wav_reports_rate_depth_subtype_and_codec(
        self, write_wav, analyze, subtype, depth, codec
    ):
        _, report, _ = analyze(write_wav("f.wav", sine(440, 2, 0.5), subtype=subtype))
        assert report["sample_rate"] == SAMPLE_RATE
        assert report["bit_depth"] == depth
        assert report["subtype"] == subtype
        assert report["codec"] == codec

    def test_flac_codec(self, tmp_path, analyze):
        import soundfile as sf

        path = tmp_path / "f.flac"
        sf.write(str(path), sine(440, 2, 0.5), SAMPLE_RATE, subtype="PCM_16")
        _, report, _ = analyze(str(path))
        assert report["codec"] == "flac"
        assert report["bit_depth"] == 16

    def test_old_fields_are_unchanged(self, write_wav, analyze):
        _, report, _ = analyze(write_wav("o.wav", sine(997, 3, 0.5)))
        for key in ("ok", "file", "duration_sec", "sample_rate", "channels", "checks", "passed"):
            assert key in report
        assert report["metrics"]["integrated_lufs"] == pytest.approx(-9.07, abs=0.1)


class TestAnalyzeBatch:
    def test_one_result_per_file_in_order(self, write_wav, run):
        a = write_wav("a.wav", sine(440, 2, 0.5))
        b = write_wav("b.wav", stereo(sine(440, 2, 0.5), sine(440, 2, 0.25)))
        code, report, _ = run("analyze-batch", a, b)
        assert code == 0
        assert report["ok"] is True
        assert [r["file"] for r in report["results"]] == [a, b]
        assert all(r["ok"] for r in report["results"])
        assert report["results"][1]["metrics"]["lr_balance_db"] == pytest.approx(6.02, abs=0.1)
        assert report["results"][0]["channels"] == 1

    def test_per_file_error_is_reported_and_exit_stays_0(self, write_wav, tmp_path, run):
        good = write_wav("g.wav", sine(440, 2, 0.5))
        missing = str(tmp_path / "nope.wav")
        code, report, err = run("analyze-batch", good, missing)
        assert code == 0
        assert report["ok"] is True
        assert report["results"][0]["ok"] is True
        assert report["results"][1] == {
            "ok": False,
            "file": missing,
            "error": {"code": "BAD_INPUT", "message": f"file not found: {missing}"},
        }
        assert "nope.wav" in err

    def test_every_file_bad_exits_2(self, tmp_path, run):
        files = [str(tmp_path / "x.wav"), str(tmp_path / "y.wav")]
        code, report, _ = run("analyze-batch", *files)
        assert code == 2
        assert report["ok"] is False
        assert report["error"]["code"] == "BAD_INPUT"
        assert [r["ok"] for r in report["results"]] == [False, False]

    def test_no_files_exits_2(self, capsys):
        assert main(["analyze-batch", "--json"]) == 2
        assert "usage:" in capsys.readouterr().err

    def test_result_matches_single_analyze(self, write_wav, run, analyze):
        path = write_wav("s.wav", sine(997, 3, 0.5))
        _, single, _ = analyze(path)
        _, batch, _ = run("analyze-batch", path)
        assert batch["results"][0] == single


class TestNullTest:
    def test_identical_files_leave_no_residual(self, write_wav, run):
        data = noise()
        a, b = write_wav("a.wav", data), write_wav("b.wav", data)
        code, report, _ = run("null-test", a, b)
        assert code == 0
        assert report["ok"] is True
        assert report["residual_dbfs"] <= -120.0
        assert report["sample_rate_differs"] is False
        assert report["length_differs"] is False
        assert report["gain_db"] == pytest.approx(0.0, abs=1e-6)

    def test_gain_matching_cancels_a_pure_gain_difference(self, write_wav, run):
        data = noise()
        a, b = write_wav("a.wav", data), write_wav("b.wav", data * 0.5)
        _, report, _ = run("null-test", a, b)
        assert report["residual_dbfs"] <= -120.0
        assert report["gain_db"] == pytest.approx(6.02, abs=0.01)

    def test_different_content_leaves_a_measurable_residual(self, write_wav, run):
        rng = np.random.default_rng(SEED + 1)
        other = rng.standard_normal((SAMPLE_RATE * 3, 2)) * 0.1
        a, b = write_wav("a.wav", noise()), write_wav("b.wav", other)
        _, report, _ = run("null-test", a, b)
        assert -23.0 < report["residual_dbfs"] < -17.0

    def test_small_added_noise_gives_the_expected_level(self, write_wav, run):
        rng = np.random.default_rng(SEED + 2)
        data = sine(997, 3, 0.5)
        dirty = data + rng.standard_normal(data.shape[0]) * 1e-3
        _, report, _ = run("null-test", write_wav("a.wav", data), write_wav("b.wav", dirty))
        assert report["residual_dbfs"] == pytest.approx(-60.0, abs=1.5)

    def test_offset_samples_aligns_a_delayed_copy(self, write_wav, run):
        data = noise(2.0, 1)[:, 0]
        delayed = np.concatenate([np.zeros(100), data])
        a, b = write_wav("a.wav", data), write_wav("b.wav", delayed)
        _, plain, _ = run("null-test", a, b)
        code, aligned, _ = run("null-test", a, b, "--offset-samples", "100")
        assert code == 0
        assert plain["residual_dbfs"] > -20.0
        assert aligned["residual_dbfs"] <= -120.0
        assert aligned["offset_samples"] == 100
        assert aligned["length_differs"] is True

    def test_length_difference_is_reported_and_overlap_compared(self, write_wav, run):
        data = noise(3.0, 1)[:, 0]
        a, b = write_wav("a.wav", data), write_wav("b.wav", data[: SAMPLE_RATE * 2])
        _, report, _ = run("null-test", a, b)
        assert report["length_differs"] is True
        assert report["length_a_samples"] == SAMPLE_RATE * 3
        assert report["length_b_samples"] == SAMPLE_RATE * 2
        assert report["compared_samples"] == SAMPLE_RATE * 2
        assert report["residual_dbfs"] <= -120.0

    def test_sample_rate_difference_is_reported_without_a_residual(self, tmp_path, write_wav, run):
        import soundfile as sf

        data = sine(440, 2, 0.5)
        a = write_wav("a.wav", data)
        other = tmp_path / "b48.wav"
        sf.write(str(other), data, 48000, subtype="FLOAT")
        code, report, _ = run("null-test", a, str(other))
        assert code == 0
        assert report["sample_rate_differs"] is True
        assert report["sample_rate_a"] == SAMPLE_RATE
        assert report["sample_rate_b"] == 48000
        assert report["residual_dbfs"] is None

    def test_missing_file_exits_2(self, write_wav, tmp_path, run):
        a = write_wav("a.wav", sine(440, 1, 0.5))
        code, report, err = run("null-test", a, str(tmp_path / "nope.wav"))
        assert code == 2
        assert report["ok"] is False
        assert report["error"]["code"] == "BAD_INPUT"
        assert "file not found" in err

    def test_offset_without_overlap_exits_2(self, write_wav, run):
        a, b = write_wav("a.wav", sine(440, 1, 0.5)), write_wav("b.wav", sine(440, 1, 0.5))
        code, report, _ = run("null-test", a, b, "--offset-samples", str(SAMPLE_RATE * 5))
        assert code == 2
        assert report["error"]["code"] == "BAD_INPUT"

    def test_needs_two_files(self, write_wav, capsys):
        assert main(["null-test", write_wav("a.wav", sine(440, 1, 0.5)), "--json"]) == 2
        assert "usage:" in capsys.readouterr().err


def test_subcommands_run_as_a_module(write_wav):
    path = write_wav("m.wav", sine(997, 3, 0.5))
    result = subprocess.run(
        [sys.executable, "-m", "frequencia_audio", "analyze-batch", path, "--json"],
        env={**os.environ, "PYTHONPATH": str(Path(__file__).parents[1] / "src")},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0
    assert json.loads(result.stdout)["results"][0]["ok"] is True
