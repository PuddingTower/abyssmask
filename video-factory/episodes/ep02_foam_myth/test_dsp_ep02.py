import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("dsp_ep02", ROOT / "video-factory/episodes/ep02_foam_myth/dsp_ep02.py")
dsp = importlib.util.module_from_spec(spec)
sys.modules["dsp_ep02"] = dsp
spec.loader.exec_module(dsp)


class TestDspEp02(unittest.TestCase):
    def test_one_percent_gap_destroys_50db_wall(self) -> None:
        # 50 dB wall with 1% open gap (0 dB TL) collapses to ~20.0 dB composite TL!
        tl_open = dsp.composite_transmission_loss_db(wall_tl_db=50.0, gap_tl_db=0.0, gap_area_fraction=0.01)
        self.assertAlmostEqual(tl_open, 19.996, places=2)
        tl_sealed = dsp.composite_transmission_loss_db(wall_tl_db=50.0, gap_tl_db=35.0, gap_area_fraction=0.01)
        self.assertGreater(tl_sealed, 48.0)

    def test_foam_barely_reduces_transmission_while_door_seal_drops_midhigh(self) -> None:
        segs = dsp.synthesize_ep02_blind_segments(sr=48000, seed=202602)
        rms_a = float(np.sqrt(np.mean(segs["group_a_bare"] ** 2)))
        rms_b = float(np.sqrt(np.mean(segs["group_b_foam"] ** 2)))
        rms_c = float(np.sqrt(np.mean(segs["group_c_sealed"] ** 2)))
        drop_foam_db = 20.0 * np.log10(rms_a / rms_b)
        drop_seal_db = 20.0 * np.log10(rms_a / rms_c)
        # Foam changes transmission < 2.0 dB; sealing the 2mm door gap cuts transmitted energy > 10 dB.
        self.assertLess(abs(drop_foam_db), 2.0)
        self.assertGreater(drop_seal_db, 10.0)

    def test_build_ep02_master_creates_linear_verified_wavs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            res = dsp.build_ep02_audio_master(Path(tmp), sr=48000)
            self.assertTrue((Path(tmp) / "ep02_master.wav").exists())
            self.assertTrue((Path(tmp) / "ep02_vertical_slice.wav").exists())
            self.assertEqual(res["normalization_type"], "linear")
            self.assertLessEqual(res["incident_peak_diff_db"], 0.01)
            self.assertGreaterEqual(res["master_integrated_lufs"], -15.5)
            self.assertLessEqual(res["master_integrated_lufs"], -13.5)
            self.assertLessEqual(res["master_true_peak_dbtp"], -1.0)


if __name__ == "__main__":
    unittest.main()
