"""CLI: `analyze <archivo> [--target-lufs N] ... --json`.

Subcomandos: `analyze-batch <archivos...> --json` (un resultado por archivo; exit 2 solo si todos
son entrada inválida) y `null-test <a> <b> [--offset-samples N] --json` (residuo en dBFS).

Exit code: 0 = todos los chequeos pasan, 1 = falló alguno (se listan), 2 = entrada inválida.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence

import numpy as np

from .loader import Audio, InputError, load_audio
from .metrics import analyze_metrics

EXIT_OK = 0
EXIT_CHECK_FAILED = 1
EXIT_BAD_INPUT = 2


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="analyze",
        description="Measure a mix (LUFS, true peak, clipping, spectrum, BPM, key) and check it.",
    )
    parser.add_argument("file", help="audio file (WAV/FLAC/OGG/AIFF; others need FFmpeg)")
    parser.add_argument("--target-lufs", type=float, help="expected integrated loudness")
    parser.add_argument(
        "--lufs-tolerance", type=float, default=0.5, help="± LU around the target (default 0.5)"
    )
    parser.add_argument("--max-true-peak", type=float, help="highest allowed true peak, in dBTP")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    return parser


def run_checks(metrics: dict[str, object], args: argparse.Namespace) -> list[dict[str, object]]:
    checks: list[dict[str, object]] = []
    if args.target_lufs is not None:
        actual = metrics["integrated_lufs"]
        passed = actual is not None and abs(float(actual) - args.target_lufs) <= args.lufs_tolerance
        checks.append(
            {
                "name": "target_lufs",
                "passed": bool(passed),
                "actual": actual,
                "expected": args.target_lufs,
                "tolerance": args.lufs_tolerance,
            }
        )
    if args.max_true_peak is not None:
        actual = metrics["true_peak_dbtp"]
        passed = actual is not None and float(actual) <= args.max_true_peak
        checks.append(
            {
                "name": "max_true_peak",
                "passed": bool(passed),
                "actual": actual,
                "limit": args.max_true_peak,
            }
        )
    return checks


def _text(report: dict[str, object]) -> str:
    lines = [f"{key}: {value}" for key, value in report["metrics"].items()]  # type: ignore[union-attr]
    for check in report["checks"]:  # type: ignore[union-attr]
        verdict = "PASS" if check["passed"] else "FAIL"
        lines.append(f"[{verdict}] {check['name']} (actual {check['actual']})")
    return "\n".join(lines)


# Piso del residuo (dBFS) para que el JSON sea numérico cuando los archivos son idénticos.
RESIDUAL_FLOOR_DBFS = -200.0


def _parse(parser: argparse.ArgumentParser, argv: Sequence[str]) -> argparse.Namespace | int:
    try:
        return parser.parse_args(argv)
    except SystemExit as exit_request:
        return int(exit_request.code) if isinstance(exit_request.code, int) else EXIT_BAD_INPUT


def _bad_input(message: str, as_json: bool, **extra: object) -> int:
    if as_json:
        error = {"code": "BAD_INPUT", "message": message}
        print(json.dumps({"ok": False, "error": error, **extra}))
    print(f"error: {message}", file=sys.stderr)
    return EXIT_BAD_INPUT


def _file_report(path: str, audio: Audio, checks: list[dict[str, object]]) -> dict[str, object]:
    failed = [str(check["name"]) for check in checks if not check["passed"]]
    return {
        "ok": True,
        "file": path,
        "duration_sec": round(audio.samples.shape[0] / audio.sample_rate, 3),
        "sample_rate": audio.sample_rate,
        "bit_depth": audio.bit_depth,
        "subtype": audio.subtype,
        "codec": audio.codec,
        "channels": audio.samples.shape[1],
        "metrics": analyze_metrics(audio),
        "checks": checks,
        "passed": not failed,
        "failed_checks": failed,
    }


def batch_main(argv: Sequence[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="analyze-batch", description="Analyze several files (stems) in one run."
    )
    parser.add_argument("files", nargs="+", help="audio files")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    args = _parse(parser, argv)
    if isinstance(args, int):
        return args
    results: list[dict[str, object]] = []
    for path in args.files:
        try:
            results.append(_file_report(path, load_audio(path), []))
        except InputError as error:
            message = str(error)
            print(f"error: {message}", file=sys.stderr)
            code = {"code": "BAD_INPUT", "message": message}
            results.append({"ok": False, "file": path, "error": code})
    if not any(result["ok"] for result in results):
        return _bad_input("no input file could be analyzed", args.json, results=results)
    if args.json:
        print(json.dumps({"ok": True, "results": results}))
    else:
        for result in results:
            print(f"== {result['file']}")
            print(_text(result) if result["ok"] else f"error: {result['error']['message']}")  # type: ignore[index]
    return EXIT_OK


def _rms_dbfs(values: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(values**2)))
    return max(20.0 * float(np.log10(rms)), RESIDUAL_FLOOR_DBFS) if rms > 0 else RESIDUAL_FLOOR_DBFS


def null_test_main(argv: Sequence[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="null-test",
        description="Residual (dBFS) of A minus gain-matched B. Positive offset skips the first "
        "N samples of B (B is late); negative skips the first N of A.",
    )
    parser.add_argument("file_a", help="reference audio")
    parser.add_argument("file_b", help="audio to compare against the reference")
    parser.add_argument("--offset-samples", type=int, default=0, help="B lags A by N samples")
    parser.add_argument("--json", action="store_true", help="print JSON instead of text")
    args = _parse(parser, argv)
    if isinstance(args, int):
        return args
    try:
        audio_a, audio_b = load_audio(args.file_a), load_audio(args.file_b)
    except InputError as error:
        return _bad_input(str(error), args.json)
    a, b = audio_a.samples, audio_b.samples
    offset = args.offset_samples
    seg_a, seg_b = (a, b[offset:]) if offset >= 0 else (a[-offset:], b)
    compared = min(seg_a.shape[0], seg_b.shape[0])
    if compared <= 0:
        return _bad_input("offset leaves no overlapping samples", args.json)
    rate_differs = audio_a.sample_rate != audio_b.sample_rate
    channels_differ = a.shape[1] != b.shape[1]
    report: dict[str, object] = {
        "ok": True,
        "file_a": args.file_a,
        "file_b": args.file_b,
        "offset_samples": offset,
        "sample_rate_a": audio_a.sample_rate,
        "sample_rate_b": audio_b.sample_rate,
        "sample_rate_differs": rate_differs,
        "length_a_samples": a.shape[0],
        "length_b_samples": b.shape[0],
        "length_differs": a.shape[0] != b.shape[0],
        "channels_differ": channels_differ,
        "compared_samples": compared,
        "gain_db": None,
        "residual_dbfs": None,
        "residual_peak_dbfs": None,
    }
    if not rate_differs and not channels_differ:
        seg_a, seg_b = seg_a[:compared], seg_b[:compared]
        energy = float(np.sum(seg_b**2))
        gain = float(np.sum(seg_a * seg_b)) / energy if energy > 0 else 0.0
        residual = seg_a - gain * seg_b
        peak = float(np.max(np.abs(residual)))
        report["gain_db"] = round(20.0 * float(np.log10(gain)), 4) if gain > 0 else None
        report["residual_dbfs"] = round(_rms_dbfs(residual), 2)
        report["residual_peak_dbfs"] = (
            round(max(20.0 * float(np.log10(peak)), RESIDUAL_FLOOR_DBFS), 2)
            if peak > 0
            else RESIDUAL_FLOOR_DBFS
        )
    if args.json:
        print(json.dumps(report))
    else:
        print("\n".join(f"{key}: {value}" for key, value in report.items()))
    return EXIT_OK


def main(argv: Sequence[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments and arguments[0] == "analyze-batch":
        return batch_main(arguments[1:])
    if arguments and arguments[0] == "null-test":
        return null_test_main(arguments[1:])
    args = _parse(build_parser(), arguments)
    if isinstance(args, int):
        return args
    try:
        audio = load_audio(args.file)
    except InputError as error:
        message = str(error)
        if args.json:
            print(json.dumps({"ok": False, "error": {"code": "BAD_INPUT", "message": message}}))
        print(f"error: {message}", file=sys.stderr)
        return EXIT_BAD_INPUT
    report = _file_report(args.file, audio, [])
    checks = run_checks(report["metrics"], args)  # type: ignore[arg-type]
    failed = [str(check["name"]) for check in checks if not check["passed"]]
    report["checks"], report["passed"], report["failed_checks"] = checks, not failed, failed
    print(json.dumps(report) if args.json else _text(report))
    if failed:
        print(f"failed checks: {', '.join(failed)}", file=sys.stderr)
        return EXIT_CHECK_FAILED
    return EXIT_OK


def entrypoint() -> None:
    sys.exit(main())


def batch_entrypoint() -> None:
    sys.exit(batch_main(sys.argv[1:]))


def null_test_entrypoint() -> None:
    sys.exit(null_test_main(sys.argv[1:]))
