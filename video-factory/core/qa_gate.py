#!/usr/bin/env python3
"""End-to-end automated QA gate: manifest lint + MP4 ffprobe/ebur128 + out-of-order seek determinism."""

from __future__ import annotations

import argparse
import importlib.util
import io
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]


def _load(rel: str, name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load {ROOT / rel}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


lm = _load("video-factory/audio/linear_master.py", "linear_master")
linter = _load("video-factory/core/manifest_linter.py", "manifest_linter")


def verify_mp4_master(
    mp4_path: Path,
    min_aac_kbps: int = 240,
    check_lufs_range: tuple[float, float] | None = (-15.5, -13.5),
) -> dict[str, Any]:
    probe_cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_streams",
        "-show_format",
        str(mp4_path),
    ]
    probe = json.loads(subprocess.check_output(probe_cmd, text=True, encoding="utf-8"))
    v_stream = next((s for s in probe["streams"] if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in probe["streams"] if s.get("codec_type") == "audio"), None)
    if not v_stream or not a_stream:
        return {"passed": False, "errors": ["Missing video or audio stream"]}

    audio_kbps = float(a_stream.get("bit_rate", 0)) / 1000.0
    loud = lm.measure_ebur128(mp4_path)
    errors: list[str] = []
    if audio_kbps < min_aac_kbps:
        errors.append(f"AAC bitrate {audio_kbps:.1f} kbps < {min_aac_kbps} kbps")
    if check_lufs_range is not None:
        lo, hi = check_lufs_range
        if not (lo <= loud["integrated_lufs"] <= hi):
            errors.append(f"Integrated LUFS {loud['integrated_lufs']} outside [{lo}, {hi}]")
    if loud["true_peak_dbtp"] > -1.0:
        errors.append(f"True Peak {loud['true_peak_dbtp']} dBTP > -1.0 dBTP")
    if v_stream.get("color_space") != "bt709":
        errors.append(f"Video color_space={v_stream.get('color_space')} != bt709")

    return {
        "passed": len(errors) == 0,
        "errors": errors,
        "width": int(v_stream["width"]),
        "height": int(v_stream["height"]),
        "duration_s": round(float(probe.get("format", {}).get("duration", 0.0)), 3),
        "audio_kbps": round(audio_kbps, 1),
        **loud,
    }


def verify_seek_determinism(
    page_url: str,
    timestamps_s: list[float],
    viewport: tuple[int, int] = (1920, 1080),
) -> dict[str, Any]:
    """Compare forward vs reversed seek(t) PNG captures; assert max pixel diff <= 1 LSB."""
    from PIL import Image
    from playwright.sync_api import sync_playwright

    def _capture(page, t_s: float) -> np.ndarray:
        page.evaluate(
            """(t) => {
              const tls = window.__timelines || {};
              for (const tl of Object.values(tls)) {
                if (tl && typeof tl.pause === 'function') tl.pause(t, false);
              }
            }""",
            t_s,
        )
        raw = page.screenshot(type="png")
        return np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), dtype=np.int16)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": viewport[0], "height": viewport[1]}, device_scale_factor=1)
        page.goto(page_url, wait_until="load")
        page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
        forward = {t: _capture(page, t) for t in timestamps_s}
        reversed_frames = {t: _capture(page, t) for t in reversed(timestamps_s)}
        browser.close()

    max_diff = max(int(np.max(np.abs(forward[t] - reversed_frames[t]))) for t in timestamps_s)
    return {"passed": max_diff <= 1, "max_pixel_abs_diff": max_diff, "checked_timestamps": len(timestamps_s)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--mp4", required=True)
    ap.add_argument("--audio-metrics", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seek-url", default=None, help="Optional HTTP/file URL for 10-point seek determinism check")
    ap.add_argument("--viewport", default="1920x1080")
    ap.add_argument("--skip-lufs-window", action="store_true", help="Skip [-15.5, -13.5] LUFS check (for un-renormalized vertical slices)")
    args = ap.parse_args()

    manifest_res = linter.validate_manifest(json.loads(Path(args.manifest).read_text(encoding="utf-8")))
    mp4_res = verify_mp4_master(
        Path(args.mp4),
        check_lufs_range=None if args.skip_lufs_window else (-15.5, -13.5),
    )
    audio_metrics = json.loads(Path(args.audio_metrics).read_text(encoding="utf-8"))
    audio_ok = (
        audio_metrics.get("normalization_type") == "linear"
        and float(audio_metrics.get("incident_peak_diff_db", 99.0)) <= 0.01
        and float(audio_metrics.get("ab_window_bgm_peak_linear", 1.0)) == 0.0
    )

    seek_res = None
    if args.seek_url:
        vw, vh = (int(x) for x in args.viewport.lower().split("x"))
        stamps = [0.5, 4.0, 12.0, 18.5, 25.0, 31.0, 36.0, 41.0, 42.5, 43.5]
        seek_res = verify_seek_determinism(args.seek_url, stamps, viewport=(vw, vh))

    passed = manifest_res.passed and mp4_res["passed"] and audio_ok and (seek_res["passed"] if seek_res else True)
    report = {
        "passed": passed,
        "manifest_passed": manifest_res.passed,
        "manifest_stats": manifest_res.stats,
        "mp4_check": mp4_res,
        "audio_fairness_passed": audio_ok,
        "seek_determinism": seek_res,
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
