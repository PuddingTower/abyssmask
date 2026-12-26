import importlib.util
import tempfile
import unittest
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("linear_master", ROOT / "video-factory/audio/linear_master.py")
lm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lm)


class TestLinearMaster(unittest.TestCase):
    def test_headphone_cue_is_stereo_4s_with_left_then_right_chime(self) -> None:
        cue = lm.generate_headphone_cue(sr=48000, duration_s=4.0)
        self.assertEqual(cue.shape, (48000 * 4, 2))
        left_early = np.max(np.abs(cue[int(1.1 * 48000) : int(1.6 * 48000), 0]))
        right_early = np.max(np.abs(cue[int(1.1 * 48000) : int(1.6 * 48000), 1]))
        left_late = np.max(np.abs(cue[int(2.1 * 48000) : int(2.6 * 48000), 0]))
        right_late = np.max(np.abs(cue[int(2.1 * 48000) : int(2.6 * 48000), 1]))
        self.assertGreater(left_early, 0.05)
        self.assertLess(right_early, 1e-6)
        self.assertLess(left_late, 1e-6)
        self.assertGreater(right_late, 0.05)

    def test_compute_linear_gain_respects_true_peak_ceiling(self) -> None:
        self.assertAlmostEqual(lm.compute_linear_gain_db(-18.4, -6.2), 4.4, places=3)
        self.assertAlmostEqual(lm.compute_linear_gain_db(-22.0, -3.0), 1.5, places=3)

    def test_verify_ab_fairness_passes_identical_and_rejects_cheating(self) -> None:
        t = np.arange(48000) / 48000.0
        pulse = 0.25 * np.sin(2.0 * np.pi * 120.0 * t)
        zeros = np.zeros((48000, 2), dtype=np.float64)
        ok = lm.verify_ab_fairness(pulse, pulse.copy(), zeros)
        self.assertTrue(ok["passed"])
        self.assertAlmostEqual(ok["incident_peak_diff_db"], 0.0, places=5)

        cheated = pulse * (10.0 ** (-0.5 / 20.0))
        bad = lm.verify_ab_fairness(pulse, cheated, zeros)
        self.assertFalse(bad["passed"])
        self.assertGreater(bad["incident_peak_diff_db"], 0.4)

    def test_master_linear_wav_hits_lufs_and_tp_targets(self) -> None:
        sr = 48000
        t = np.arange(sr * 6) / sr
        tone = 0.12 * np.sin(2.0 * np.pi * 220.0 * t)
        mix = np.column_stack([tone, tone])
        zeros = np.zeros((sr, 2), dtype=np.float64)
        with tempfile.TemporaryDirectory() as tmp:
            out_wav = Path(tmp) / "master.wav"
            out_json = Path(tmp) / "metrics.json"
            metrics = lm.master_linear_wav(mix, tone[:sr], tone[:sr], zeros, out_wav, out_json, sr=sr)
            self.assertTrue(out_wav.exists())
            self.assertEqual(metrics["normalization_type"], "linear")
            self.assertLessEqual(metrics["master_true_peak_dbtp"], -1.45)
            self.assertGreaterEqual(metrics["master_integrated_lufs"], -14.4)
            self.assertLessEqual(metrics["master_integrated_lufs"], -13.6)


if __name__ == "__main__":
    unittest.main()
