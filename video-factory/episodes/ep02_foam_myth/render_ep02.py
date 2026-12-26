#!/usr/bin/env python3
"""Render EP02 16:9 and 9:16 via HyperFrames CLI and remux with 24-bit WAV -> AAC-LC 256 kbps."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
HF_CLI = Path(r"C:\Users\Administrator\.config\magpie\library\skills\hyperframes\scripts\plugin-cli.mjs")
EP_DIR = ROOT / "video-factory/episodes/ep02_foam_myth"
BUILD_DIR = EP_DIR / "build"
OUT_DIR = ROOT / "deliverables"


def _audio_codec_args() -> list[str]:
    """Use Windows MediaFoundation CBR AAC-LC 256k when available (exact 256 kbps even across silence gaps)."""
    if sys.platform == "win32":
        enc = subprocess.run(
            ["ffmpeg", "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        if "aac_mf" in enc.stdout:
            return ["-c:a", "aac_mf", "-b:a", "256k"]
    return ["-c:a", "aac", "-b:a", "256k", "-aac_coder", "twoloop", "-cutoff", "20000"]


def _render_and_remux(hf_proj: Path, wav_path: Path, out_mp4: Path, remux_only: bool = False) -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    raw_mp4 = BUILD_DIR / f"{out_mp4.stem}_raw.mp4"
    if not remux_only or not raw_mp4.exists():
        subprocess.run(
            [
                "node",
                str(HF_CLI),
                "render",
                str(hf_proj),
                "--output",
                str(raw_mp4),
                "--quality",
                "high",
                "--workers",
                "4",
            ],
            check=True,
        )
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "warning",
            "-i",
            str(raw_mp4),
            "-i",
            str(wav_path),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "libx264",
            "-profile:v",
            "high",
            "-preset",
            "slow",
            "-crf",
            "16",
            "-pix_fmt",
            "yuv420p",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_range",
            "tv",
            "-x264-params",
            "aq-mode=3:colorprim=bt709:transfer=bt709:colormatrix=bt709",
            *_audio_codec_args(),
            "-movflags",
            "+faststart",
            "-shortest",
            str(out_mp4),
        ],
        check=True,
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--remux-only", action="store_true", help="Reuse existing *_raw.mp4 and remux with linear WAV")
    args = ap.parse_args()
    _render_and_remux(
        EP_DIR / "hf-16x9",
        BUILD_DIR / "ep02_master.wav",
        OUT_DIR / "ep02-foam-vs-soundproofing-1080p.mp4",
        remux_only=args.remux_only,
    )
    _render_and_remux(
        EP_DIR / "hf-9x16",
        BUILD_DIR / "ep02_vertical_slice.wav",
        OUT_DIR / "ep02-vertical-ear-test-1080x1920.mp4",
        remux_only=args.remux_only,
    )


if __name__ == "__main__":
    main()
