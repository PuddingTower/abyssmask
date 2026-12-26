#!/usr/bin/env python3
"""
Deterministic 120s 1080p Demo Video Capture for LAB-01 (public/labs/standing-wave-lab.html).
Drives the exact same verified single-file offline HTML via window.__labSeek(tSec) over localhost HTTP,
paired with a zero-compression linear-mastered (-14.0 LUFS, AAC-LC 256 kbps) acoustic standing-wave demo audio track.
"""

from __future__ import annotations

import functools
import http.server
import importlib.util
import math
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]
LAB_DIR = Path(__file__).resolve().parent
HTML_SOURCE = ROOT / "public/labs/standing-wave-lab.html"
OUT_MP4 = ROOT / "deliverables/lab01-standing-wave-demo-1080p.mp4"
OUT_AUDIO_METRICS = LAB_DIR / "build/lab01_audio_metrics.json"
OUT_WAV = LAB_DIR / "build/lab01_master.wav"

_lm_spec = importlib.util.spec_from_file_location("linear_master", ROOT / "video-factory/audio/linear_master.py")
lm = importlib.util.module_from_spec(_lm_spec)
sys.modules["linear_master"] = lm
_lm_spec.loader.exec_module(lm)


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass


def synthesize_lab01_demo_audio(duration_s: float = 120.0, sr: int = 48000) -> dict[str, Any]:
    """Generate deterministic linear-mastered acoustic track matching the 6-step 120s LAB-01 walkthrough."""
    n = int(round(duration_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # Instantaneous standing-wave demo frequency & relative SPL envelope aligned with window.__labSeek(t):
    # 0..20s: Step 0 overview (41 Hz mode + warm harmonic pad)
    # 20..40s: Step 1 corner antinode boom (41 Hz prominent + harmonic cue)
    # 40..60s: Step 2 slide from corner (0.05) -> center null (0.50), level drops cleanly by ~14 dB
    # 60..80s: Step 3 room length stretch 4.2m -> 5.0m (pitch sweeps smoothly 40.8 Hz -> 34.3 Hz)
    # 80..110s: Step 4/5 cut-only PEQ peak shaving (0 dB -> -9 dB cut on 41 Hz mode, smooth relief)
    # 110..120s: Outro calm Nocturne resolve
    freq = np.full(n, 40.83, dtype=np.float64)
    in_step3 = (t >= 60.0) & (t < 80.0)
    u3 = (t[in_step3] - 60.0) / 20.0
    lx3 = 4.2 + 0.8 * u3
    freq[in_step3] = 343.0 / (2.0 * lx3)

    phase = 2.0 * np.pi * np.cumsum(freq) / sr
    # Fundamental modal hum + gentle 2nd harmonic (audible even on small speakers, true sub-bass on headphones)
    hum_core = 0.72 * np.sin(phase) + 0.28 * np.sin(2.0 * phase)

    # Spatial/PEQ gain envelope (linear physics response, zero dynamic compression!)
    gain_db = np.full(n, -2.0, dtype=np.float64)
    in_s1 = (t >= 20.0) & (t < 40.0)
    gain_db[in_s1] = 0.0
    in_s2 = (t >= 40.0) & (t < 60.0)
    u2 = (t[in_s2] - 40.0) / 20.0
    x2 = 0.05 + 0.45 * u2
    gain_db[in_s2] = 20.0 * np.log10(np.maximum(0.18, np.abs(np.cos(np.pi * x2))))
    in_s3 = (t >= 60.0) & (t < 80.0)
    gain_db[in_s3] = -0.5
    in_s45 = (t >= 80.0) & (t < 110.0)
    u45 = (t[in_s45] - 80.0) / 30.0
    gain_db[in_s45] = -9.0 * u45
    in_end = t >= 110.0
    gain_db[in_end] = -9.0

    hum_env = 0.14 * (10.0 ** (gain_db / 20.0))
    hum_sig = hum_env * hum_core

    # Subtle ambient Nocturne stereo bed (kept muted during 40..60s null sweep & 80..105s PEQ demo for ear clarity)
    pad_l = 0.055 * np.sin(2.0 * np.pi * 165.0 * t) + 0.032 * np.sin(2.0 * np.pi * 247.5 * t)
    pad_r = 0.055 * np.sin(2.0 * np.pi * 165.0 * t + 0.15) + 0.032 * np.sin(2.0 * np.pi * 247.5 * t + 0.4)
    bgm = np.column_stack([pad_l, pad_r])

    # Crisp mute inside key auditory comparison window (40..60s)
    fade = int(0.4 * sr)
    m0, m1 = int(40.0 * sr), int(60.0 * sr)
    bgm[m0 - fade : m0, :] *= np.linspace(1.0, 0.0, fade)[:, None]
    bgm[m0:m1, :] = 0.0
    bgm[m1 : m1 + fade, :] *= np.linspace(0.0, 1.0, fade)[:, None]

    # Gentle step-transition chimes
    for cue_t in (0.3, 20.1, 40.1, 60.1, 80.1, 100.1):
        i0 = int(cue_t * sr)
        clen = int(0.55 * sr)
        i1 = min(n, i0 + clen)
        ct = np.arange(i1 - i0, dtype=np.float64) / sr
        env = (1.0 - np.exp(-ct / 0.006)) * np.exp(-ct / 0.14)
        chime = 0.07 * env * np.sin(2.0 * np.pi * 660.0 * ct)
        bgm[i0:i1, 0] += chime
        bgm[i0:i1, 1] += chime

    mix = np.column_stack([hum_sig, hum_sig]) + bgm
    edge = int(0.8 * sr)
    mix[:edge, :] *= np.linspace(0.0, 1.0, edge)[:, None]
    mix[-edge:, :] *= np.linspace(1.0, 0.0, edge)[:, None]

    ref = hum_core[:sr]
    return lm.master_linear_wav(
        mix_f64=mix,
        incident_a=ref,
        incident_b=ref.copy(),
        bgm_ab_slice=bgm[int(41.0 * sr) : int(59.0 * sr), :],
        out_wav=OUT_WAV,
        out_metrics=OUT_AUDIO_METRICS,
        sr=sr,
    )


def _audio_codec_args() -> list[str]:
    if sys.platform == "win32":
        enc = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True, check=False)
        if "aac_mf" in enc.stdout:
            return ["-c:a", "aac_mf", "-b:a", "256k"]
    return ["-c:a", "aac", "-b:a", "256k", "-aac_coder", "twoloop", "-cutoff", "20000"]


def capture_demo(duration_s: float = 120.0, fps: int = 30, width: int = 1920, height: int = 1080) -> None:
    if not HTML_SOURCE.exists():
        raise FileNotFoundError(f"Deploy verified HTML to {HTML_SOURCE} before recording demo.")

    print("[lab01] Synthesizing linear-mastered 120s acoustic demo audio...", flush=True)
    metrics = synthesize_lab01_demo_audio(duration_s=duration_s, sr=48000)
    print(f"[lab01] Audio mastered: LUFS={metrics['master_integrated_lufs']}, TP={metrics['master_true_peak_dbtp']}", flush=True)

    handler = functools.partial(_QuietHandler, directory=str(HTML_SOURCE.parent))
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/{HTML_SOURCE.name}#mode=studio&theme=dark"

    OUT_MP4.parent.mkdir(parents=True, exist_ok=True)
    total_frames = int(round(duration_s * fps))
    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "-r",
        str(fps),
        "-i",
        "pipe:0",
        "-i",
        str(OUT_WAV),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-preset",
        "medium",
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
        str(OUT_MP4),
    ]

    t0 = time.time()
    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                    "--use-gl=angle",
                    "--use-angle=d3d11",
                    "--force_high_performance_gpu",
                ],
            )
            page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
            page.goto(url, wait_until="load", timeout=20000)
            page.wait_for_function("() => Boolean(window.__studio && window.__labSeek)", timeout=15000)
            page.wait_for_timeout(800)

            for i in range(total_frames):
                t_s = i / fps
                page.evaluate("(t) => window.__labSeek(t)", t_s)
                # Let WebGL/UI settle on step boundaries (every 600 frames)
                if i % (fps * 20) == 0:
                    page.wait_for_timeout(120)
                png = page.screenshot(type="png", animations="allow")
                proc.stdin.write(png)
                if (i + 1) % (fps * 10) == 0 or (i + 1) == total_frames:
                    dt = time.time() - t0
                    print(f"[lab01] captured {i + 1}/{total_frames} frames ({(i + 1) / max(dt, 0.1):.1f} fps, {dt:.1f}s)", flush=True)

            browser.close()
    finally:
        proc.stdin.close()
        rc = proc.wait()
        server.shutdown()
        if rc != 0:
            raise RuntimeError(f"FFmpeg exited with code {rc}")

    print(f"[lab01] Demo MP4 complete -> {OUT_MP4}", flush=True)


if __name__ == "__main__":
    capture_demo()
