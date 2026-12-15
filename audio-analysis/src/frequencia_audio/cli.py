"""CLI: `analyze <archivo> [--target-lufs N] ... --json`.

Exit code: 0 = todos los chequeos pasan, 1 = falló alguno (se listan), 2 = entrada inválida.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence

from .loader import InputError, load_audio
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


def main(argv: Sequence[str] | None = None) -> int:
    try:
        args = build_parser().parse_args(argv)
    except SystemExit as exit_request:
        return int(exit_request.code) if isinstance(exit_request.code, int) else EXIT_BAD_INPUT
    try:
        audio = load_audio(args.file)
    except InputError as error:
        message = str(error)
        if args.json:
            print(json.dumps({"ok": False, "error": {"code": "BAD_INPUT", "message": message}}))
        print(f"error: {message}", file=sys.stderr)
        return EXIT_BAD_INPUT
    metrics = analyze_metrics(audio)
    checks = run_checks(metrics, args)
    failed = [str(check["name"]) for check in checks if not check["passed"]]
    report: dict[str, object] = {
        "ok": True,
        "file": args.file,
        "duration_sec": round(audio.samples.shape[0] / audio.sample_rate, 3),
        "sample_rate": audio.sample_rate,
        "channels": audio.samples.shape[1],
        "metrics": metrics,
        "checks": checks,
        "passed": not failed,
        "failed_checks": failed,
    }
    print(json.dumps(report) if args.json else _text(report))
    if failed:
        print(f"failed checks: {', '.join(failed)}", file=sys.stderr)
        return EXIT_CHECK_FAILED
    return EXIT_OK


def entrypoint() -> None:
    sys.exit(main())
