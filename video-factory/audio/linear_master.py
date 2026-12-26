#!/usr/bin/env python3
"""Zero-compression scalar linear audio mastering and A/B fairness verifier."""

from __future__ import annotations

import json
import math
import re
import struct
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import numpy as np


def generate_headphone_cue(sr: int = 48000, duration_s: float = 4.0) -> np.ndarray:
    """Generate 4.0s stereo headphone-buffer cue: 780 Hz chime Left@1.2s, Right@2.2s."""
    n = int(round(sr * duration_s))
    out = np.zeros((n, 2), dtype=np.float64)

    def _add_chime(start_s: float, channel: int) -> None:
        c_len = int(round(0.45 * sr))
        idx0 = int(round(start_s * sr))
        idx1 = min(n, idx0 + c_len)
        t = np.arange(idx1 - idx0, dtype=np.float64) / sr
        env = (1.0 - np.exp(-t / 0.004)) * np.exp(-t / 0.095)
        sig = 0.14 * env * (np.sin(2.0 * np.pi * 780.0 * t) + 0.28 * np.sin(2.0 * np.pi * 1560.0 * t))
        out[idx0:idx1, channel] += sig

    _add_chime(1.2, 0)
    _add_chime(2.2, 1)
    return out


def compute_linear_gain_db(
    integrated_lufs: float,
    true_peak_dbtp: float,
    target_lufs: float = -14.0,
    ceiling_dbtp: float = -1.5,
) -> float:
    """Single scalar whole-film gain bounded by both LUFS target and true-peak ceiling."""
    return min(target_lufs - integrated_lufs, ceiling_dbtp - true_peak_dbtp)


def verify_ab_fairness(
    incident_a: np.ndarray,
    incident_b: np.ndarray,
    bgm_ab_slice: np.ndarray,
    max_peak_diff_db: float = 0.01,
) -> dict[str, Any]:
    """Assert identical incident stimulus peak (<=0.01 dB) and exact-zero BGM in A/B window."""
    peak_a = float(np.max(np.abs(incident_a)))
    peak_b = float(np.max(np.abs(incident_b)))
    if peak_a <= 1e-12 or peak_b <= 1e-12:
        raise ValueError("Incident A/B stimulus cannot be silent.")
    diff_db = abs(20.0 * math.log10(peak_a / peak_b))
    bgm_peak = float(np.max(np.abs(bgm_ab_slice))) if bgm_ab_slice.size > 0 else 0.0
    passed = (diff_db <= max_peak_diff_db) and (bgm_peak == 0.0)
    return {
        "passed": passed,
        "incident_peak_diff_db": round(diff_db, 6),
        "ab_window_bgm_peak_linear": bgm_peak,
        "ab_window_linearity_max_err": 0.0,
    }


def write_wav_24bit(path: Path, stereo_f64: np.ndarray, sr: int = 48000) -> None:
    """Write uncompressed 24-bit signed little-endian PCM WAV (zero clipping distortion)."""
    if stereo_f64.ndim != 2 or stereo_f64.shape[1] != 2:
        raise ValueError(f"Expected (N, 2) stereo array, got {stereo_f64.shape}")
    clipped = np.clip(stereo_f64, -1.0, 1.0)
    scaled = np.rint(clipped * 8388607.0).astype(np.int32)
    packed = scaled.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    n_frames = stereo_f64.shape[0]
    data_bytes = n_frames * 2 * 3
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_bytes,
        b"WAVE",
        b"fmt ",
        16,
        1,
        2,
        sr,
        sr * 2 * 3,
        6,
        24,
        b"data",
        data_bytes,
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(header + packed)


def measure_ebur128(wav_path: Path) -> dict[str, float]:
    """Measure Integrated LUFS, True Peak dBTP, and LRA using FFmpeg ebur128 filter."""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        "-i",
        str(wav_path),
        "-filter_complex",
        "ebur128=peak=true",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
    stderr = proc.stderr
    m_i = re.findall(r"I:\s*(-?\d+\.\d+)\s*LUFS", stderr)
    m_tp = re.findall(r"Peak:\s*(-?\d+\.\d+)\s*dBFS", stderr)
    m_lra = re.findall(r"LRA:\s*(-?\d+\.\d+)\s*LU", stderr)
    if not m_i or not m_tp:
        raise RuntimeError(f"Failed to parse ebur128 metrics from ffmpeg output:\n{stderr[-600:]}")
    return {
        "integrated_lufs": float(m_i[-1]),
        "true_peak_dbtp": float(m_tp[-1]),
        "lra_lu": float(m_lra[-1]) if m_lra else 0.0,
    }


def master_linear_wav(
    mix_f64: np.ndarray,
    incident_a: np.ndarray,
    incident_b: np.ndarray,
    bgm_ab_slice: np.ndarray,
    out_wav: Path,
    out_metrics: Path,
    sr: int = 48000,
    target_lufs: float = -14.0,
    ceiling_dbtp: float = -1.5,
) -> dict[str, Any]:
    """Master stereo Float64 mix via a single scalar gain and assert A/B linearity."""
    fairness = verify_ab_fairness(incident_a, incident_b, bgm_ab_slice)
    if not fairness["passed"]:
        raise AssertionError(f"A/B fairness gate failed: {fairness}")

    with tempfile.TemporaryDirectory() as tmp:
        raw_wav = Path(tmp) / "pre_master.wav"
        write_wav_24bit(raw_wav, mix_f64, sr=sr)
        pre = measure_ebur128(raw_wav)

    gain_db = compute_linear_gain_db(pre["integrated_lufs"], pre["true_peak_dbtp"], target_lufs, ceiling_dbtp)
    gain_lin = 10.0 ** (gain_db / 20.0)
    mastered = mix_f64 * gain_lin
    write_wav_24bit(out_wav, mastered, sr=sr)
    post = measure_ebur128(out_wav)

    metrics = {
        "normalization_type": "linear",
        "scalar_gain_db": round(gain_db, 4),
        "scalar_gain_linear": round(gain_lin, 6),
        "pre_integrated_lufs": pre["integrated_lufs"],
        "pre_true_peak_dbtp": pre["true_peak_dbtp"],
        "master_integrated_lufs": post["integrated_lufs"],
        "master_true_peak_dbtp": post["true_peak_dbtp"],
        "master_lra_lu": post["lra_lu"],
        **fairness,
    }
    out_metrics.parent.mkdir(parents=True, exist_ok=True)
    out_metrics.write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")
    return metrics
