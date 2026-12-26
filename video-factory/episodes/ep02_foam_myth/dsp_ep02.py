#!/usr/bin/env python3
"""EP02 pure-code acoustic physics DSP: bare wall vs 5cm open-cell foam vs sealed 2mm door gap."""

from __future__ import annotations

import importlib.util
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parents[3]
_lm_spec = importlib.util.spec_from_file_location("linear_master", ROOT / "video-factory/audio/linear_master.py")
lm = importlib.util.module_from_spec(_lm_spec)
sys.modules["linear_master"] = lm
_lm_spec.loader.exec_module(lm)


def composite_transmission_loss_db(wall_tl_db: float, gap_tl_db: float, gap_area_fraction: float) -> float:
    """Area-weighted composite sound transmission loss: tau_bar = (1-f)*tau_w + f*tau_g."""
    f = max(0.0, min(1.0, gap_area_fraction))
    tau_w = 10.0 ** (-wall_tl_db / 10.0)
    tau_g = 10.0 ** (-gap_tl_db / 10.0)
    tau_bar = max(1e-12, (1.0 - f) * tau_w + f * tau_g)
    return -10.0 * math.log10(tau_bar)


def _synth_neighbor_stimulus(sr: int = 48000, duration_s: float = 6.5, seed: int = 202602) -> np.ndarray:
    """Deterministic zero-copyright neighbor speech-formant + low-frequency footstep stimulus."""
    rng = np.random.default_rng(seed)
    n = int(round(sr * duration_s))
    out = np.zeros(n, dtype=np.float64)

    # Periodic vocal-tract formant bursts (simulated neighbor TV/speech 135 Hz F0 + 650/1550/2650 Hz formants)
    sos_voice_band = signal.butter(2, [280.0 / (sr / 2.0), 3400.0 / (sr / 2.0)], btype="band", output="sos")
    for idx, burst_t in enumerate((0.35, 1.30, 2.25, 3.20, 4.15, 5.10)):
        i0 = int(burst_t * sr)
        blen = int(0.72 * sr)
        i1 = min(n, i0 + blen)
        bt = np.arange(i1 - i0, dtype=np.float64) / sr
        f0 = 135.0 + (idx % 3) * 16.0 + 18.0 * np.sin(2.0 * np.pi * 2.8 * bt)
        phase = 2.0 * np.pi * np.cumsum(f0) / sr
        # Rich harmonic buzz (sawtooth-like) + breathy consonant sibilance
        glottal = np.tanh(3.2 * np.sin(phase)) + 0.55 * np.sin(2.0 * phase) + 0.35 * np.sin(3.0 * phase) + 0.25 * rng.standard_normal(len(bt))
        env = np.sin(np.pi * np.clip(bt / 0.72, 0.0, 1.0)) ** 1.15
        seg = 0.55 * signal.sosfilt(sos_voice_band, glottal)
        for fc, q, amp in ((650.0, 2.0, 0.65), (1550.0, 2.4, 0.55), (2650.0, 2.8, 0.35)):
            b, a = signal.iirpeak(fc / (sr / 2.0), q)
            seg += amp * signal.lfilter(b, a, glottal)
        # Normalize vocal burst cleanly before weighting
        seg_rms = float(np.sqrt(np.mean(seg * seg)))
        if seg_rms > 1e-6:
            seg = seg / seg_rms * 0.22
        out[i0:i1] += env * seg

    # Low-frequency floor impact thuds (64 Hz + 118 Hz modal pair)
    for step_t in (0.90, 2.80, 4.70):
        i0 = int(step_t * sr)
        slen = int(0.45 * sr)
        i1 = min(n, i0 + slen)
        st = np.arange(i1 - i0, dtype=np.float64) / sr
        thud = (
            0.16 * np.exp(-st / 0.085) * np.sin(2.0 * np.pi * 64.0 * st)
            + 0.09 * np.exp(-st / 0.048) * np.sin(2.0 * np.pi * 118.0 * st)
        )
        out[i0:i1] += thud

    return out


def _apply_room_ir(dry: np.ndarray, sr: int, rt60_s: float, hf_damp: float) -> np.ndarray:
    """Deterministic early-reflection + exponential decay tail modeling indoor reverberation."""
    ir_len = int(round(sr * min(1.2, rt60_s * 1.1)))
    ir = np.zeros(ir_len, dtype=np.float64)
    ir[0] = 1.0
    taps = [
        (0.011, 0.28),
        (0.019, -0.22),
        (0.031, 0.19),
        (0.047, -0.15),
        (0.071, 0.11),
        (0.103, -0.08),
    ]
    for delay_s, amp in taps:
        idx = int(delay_s * sr)
        if idx < ir_len:
            ir[idx] += amp * math.exp(-6.91 * delay_s / max(rt60_s, 0.08))
    wet = signal.fftconvolve(dry, ir, mode="full")[: len(dry)]
    sos_lp = signal.butter(1, hf_damp / (sr / 2.0), btype="low", output="sos")
    return 0.72 * dry + 0.28 * signal.sosfilt(sos_lp, wet)


def synthesize_ep02_blind_segments(sr: int = 48000, seed: int = 202602) -> dict[str, np.ndarray]:
    """Synthesize equal-incident A (bare + 2mm gap), B (5cm foam + 2mm gap), C (sealed gap)."""
    incident = _synth_neighbor_stimulus(sr=sr, duration_s=6.5, seed=seed)

    # Wall transmission (mass-law lowpass, STC 50 @ mid-high; sub-150Hz thud still transmits)
    sos_wall = signal.butter(2, 160.0 / (sr / 2.0), btype="low", output="sos")
    through_wall = 0.22 * signal.sosfilt(sos_wall, incident)

    # 2mm door perimeter slit (~1% area fraction) leaks mid-high speech almost unattenuated
    sos_gap = signal.butter(2, 260.0 / (sr / 2.0), btype="high", output="sos")
    through_open_gap = 0.48 * signal.sosfilt(sos_gap, incident)

    # Group A: Bare room (longer indoor reverb RT60=0.85s) + open 2mm gap
    raw_a = through_wall + through_open_gap
    group_a = _apply_room_ir(raw_a, sr=sr, rt60_s=0.85, hf_damp=4200.0)

    # Group B: 5cm open-cell acoustic foam on walls -> kills indoor reverb (RT60=0.20s),
    # porous flow resistivity cuts transmitted sound by <1.5 dB above 1 kHz, ~0 dB at low freq.
    sos_foam_leak = signal.butter(1, 3200.0 / (sr / 2.0), btype="low", output="sos")
    raw_b = through_wall + 0.93 * signal.sosfilt(sos_foam_leak, through_open_gap)
    group_b = _apply_room_ir(raw_b, sr=sr, rt60_s=0.20, hf_damp=1800.0)

    # Group C: Same wall, 2mm perimeter weatherstrip + bottom drop seal (-24 dB slit collapse)
    through_sealed_gap = 0.032 * signal.sosfilt(sos_gap, incident)
    raw_c = through_wall + through_sealed_gap
    group_c = _apply_room_ir(raw_c, sr=sr, rt60_s=0.45, hf_damp=2800.0)

    return {
        "incident_ref": incident,
        "group_a_bare": np.column_stack([group_a, group_a]),
        "group_b_foam": np.column_stack([group_b, group_b]),
        "group_c_sealed": np.column_stack([group_c, group_c]),
    }


def _synth_nocturne_bed(total_s: float, sr: int = 48000, seed: int = 202602) -> np.ndarray:
    """Subtle dark-field Nocturne V2 harmonic pad + scene-beat marimba accents + outro brown mask."""
    rng = np.random.default_rng(seed + 7)
    n_total = int(round(total_s * sr))
    t = np.arange(n_total, dtype=np.float64) / sr

    # Warm Nocturne drone (A2=110 Hz, E3=165 Hz, A3=220 Hz, E4=330 Hz) with slow breathing LFO
    breath = 0.80 + 0.20 * np.sin(2.0 * np.pi * 0.125 * t)
    pad_l = (
        0.070 * np.sin(2.0 * np.pi * 110.0 * t)
        + 0.052 * np.sin(2.0 * np.pi * 165.0 * t + 0.3)
        + 0.036 * np.sin(2.0 * np.pi * 220.0 * t + 0.7)
        + 0.020 * np.sin(2.0 * np.pi * 330.0 * t + 1.1)
    ) * breath
    pad_r = (
        0.070 * np.sin(2.0 * np.pi * 110.0 * t + 0.08)
        + 0.052 * np.sin(2.0 * np.pi * 165.0 * t + 0.55)
        + 0.036 * np.sin(2.0 * np.pi * 220.0 * t + 0.95)
        + 0.020 * np.sin(2.0 * np.pi * 330.0 * t + 1.45)
    ) * breath

    # Gentle pink/brown oceanic floor (warm bed outside blind window, rises softly in outro)
    white = rng.standard_normal(n_total)
    sos_brown = signal.butter(2, 240.0 / (sr / 2.0), btype="low", output="sos")
    ocean_raw = signal.sosfilt(sos_brown, white)
    ocean_norm = ocean_raw / max(np.std(ocean_raw), 1e-6)
    ocean = 0.044 * np.tanh(ocean_norm * 0.55)
    outro_env = np.clip((t - 113.0) / 4.0, 0.0, 1.0)
    ocean_gain = 1.0 + 0.45 * outro_env

    bgm = np.column_stack([pad_l + ocean * ocean_gain, pad_r + ocean * ocean_gain])

    # Soft crystalline scene-cut cues (strictly outside 83.5..112.5s)
    for cue_t, freq in ((0.4, 523.25), (24.1, 587.33), (56.1, 659.25), (112.4, 440.0), (132.0, 523.25)):
        i0 = int(cue_t * sr)
        clen = int(0.85 * sr)
        i1 = min(n_total, i0 + clen)
        ct = np.arange(i1 - i0, dtype=np.float64) / sr
        env = (1.0 - np.exp(-ct / 0.008)) * np.exp(-ct / 0.22)
        ping = 0.055 * env * (np.sin(2.0 * np.pi * freq * ct) + 0.25 * np.sin(2.0 * np.pi * freq * 2.0 * ct))
        bgm[i0:i1, 0] += ping
        bgm[i0:i1, 1] += ping

    # Smooth fade-out before 83.5s and fade-in after 112.5s; exact 0.0 inside 83.5..112.5s
    fade_len = int(0.6 * sr)
    m0, m1 = int(83.5 * sr), int(112.5 * sr)
    bgm[m0 - fade_len : m0, :] *= np.linspace(1.0, 0.0, fade_len)[:, None]
    bgm[m0:m1, :] = 0.0
    bgm[m1 : m1 + fade_len, :] *= np.linspace(0.0, 1.0, fade_len)[:, None]

    # Gentle intro/outro fades at edges of the 148s film
    edge = int(0.8 * sr)
    bgm[:edge, :] *= np.linspace(0.0, 1.0, edge)[:, None]
    bgm[-edge:, :] *= np.linspace(1.0, 0.0, edge)[:, None]
    return bgm


def _compute_envelope_dbfs(stereo: np.ndarray, gain_lin: float, sr: int, fps: int = 30) -> list[float]:
    """Compute per-frame fixed-scale absolute dBFS RMS curve (zero AGC) for synchronized visuals."""
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1]) * gain_lin
    hop = sr // fps
    n_frames = len(mono) // hop
    vals: list[float] = []
    for k in range(n_frames):
        seg = mono[k * hop : (k + 1) * hop]
        rms = float(np.sqrt(np.mean(seg * seg)))
        db = max(-60.0, 20.0 * math.log10(max(rms, 1e-6)))
        vals.append(round(db, 2))
    return vals


def build_ep02_audio_master(out_dir: Path, sr: int = 48000) -> dict[str, Any]:
    """Assemble full 148s linear-mastered WAV + zero-recompression 44s vertical slice WAV."""
    out_dir.mkdir(parents=True, exist_ok=True)
    total_s = 148.0
    n_total = int(round(total_s * sr))
    mix = np.zeros((n_total, 2), dtype=np.float64)

    bgm = _synth_nocturne_bed(total_s=total_s, sr=sr, seed=202602)
    mix += bgm

    # 84.0..88.0s: 4.0s headphone calibration buffer cue
    cue = lm.generate_headphone_cue(sr=sr, duration_s=4.0)
    c0 = int(84.0 * sr)
    mix[c0 : c0 + len(cue), :] += cue

    # 88.0..111.5s: 23.5s A/B/C equal-incident blind test (6.5s each + 2.0s crisp silence gaps)
    segs = synthesize_ep02_blind_segments(sr=sr, seed=202602)
    for start_s, key in ((88.0, "group_a_bare"), (96.5, "group_b_foam"), (105.0, "group_c_sealed")):
        s0 = int(start_s * sr)
        arr = segs[key]
        mix[s0 : s0 + len(arr), :] += arr

    bgm_ab_slice = bgm[int(88.0 * sr) : int(112.0 * sr), :]
    metrics = lm.master_linear_wav(
        mix_f64=mix,
        incident_a=segs["incident_ref"],
        incident_b=segs["incident_ref"].copy(),
        bgm_ab_slice=bgm_ab_slice,
        out_wav=out_dir / "ep02_master.wav",
        out_metrics=out_dir / "ep02_audio_metrics.json",
        sr=sr,
    )

    # Export calibrated per-group RMS and fixed-scale dBFS envelopes for HyperFrames visualizers
    g = float(metrics["scalar_gain_linear"])
    rms_a = float(np.sqrt(np.mean((segs["group_a_bare"] * g) ** 2)))
    rms_b = float(np.sqrt(np.mean((segs["group_b_foam"] * g) ** 2)))
    rms_c = float(np.sqrt(np.mean((segs["group_c_sealed"] * g) ** 2)))
    telemetry = {
        "scalar_gain_db": metrics["scalar_gain_db"],
        "group_a_rms_dbfs": round(20.0 * math.log10(max(rms_a, 1e-6)), 2),
        "group_b_rms_dbfs": round(20.0 * math.log10(max(rms_b, 1e-6)), 2),
        "group_c_rms_dbfs": round(20.0 * math.log10(max(rms_c, 1e-6)), 2),
        "foam_reduction_db": round(20.0 * math.log10(rms_a / max(rms_b, 1e-6)), 2),
        "seal_reduction_db": round(20.0 * math.log10(rms_a / max(rms_c, 1e-6)), 2),
        "composite_tl_open_db": round(composite_transmission_loss_db(50.0, 0.0, 0.01), 2),
        "composite_tl_sealed_db": round(composite_transmission_loss_db(50.0, 35.0, 0.01), 2),
        "envelopes_30fps_dbfs": {
            "group_a_bare": _compute_envelope_dbfs(segs["group_a_bare"], g, sr, fps=30),
            "group_b_foam": _compute_envelope_dbfs(segs["group_b_foam"], g, sr, fps=30),
            "group_c_sealed": _compute_envelope_dbfs(segs["group_c_sealed"], g, sr, fps=30),
        },
    }
    (out_dir / "ep02_telemetry.json").write_text(json.dumps(telemetry, ensure_ascii=False, indent=2), encoding="utf-8")

    # Export 44s vertical slice (84.0..128.0s) using exact same scalar linear gain (zero re-normalization)
    v0, v1 = int(84.0 * sr), int(128.0 * sr)
    lm.write_wav_24bit(out_dir / "ep02_vertical_slice.wav", mix[v0:v1, :] * g, sr=sr)
    return metrics


if __name__ == "__main__":
    out = ROOT / "video-factory/episodes/ep02_foam_myth/build"
    info = build_ep02_audio_master(out)
    print(f"EP02 audio mastered -> {out} (LUFS={info['master_integrated_lufs']}, TP={info['master_true_peak_dbtp']})")
