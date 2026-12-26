import subprocess
import tempfile
import unittest
from pathlib import Path
import numpy as np

from video_factory_loader import load_module

qa = load_module("video-factory/core/qa_gate.py", "qa_gate")
lm = load_module("video-factory/audio/linear_master.py", "linear_master")


class TestQaGate(unittest.TestCase):
    def test_verify_mp4_master_passes_compliant_256k_bt709_clip(self) -> None:
        sr = 48000
        rng = np.random.default_rng(42)
        t = np.arange(sr * 2) / sr
        tone = 0.14 * np.sin(2.0 * np.pi * 220.0 * t)
        mix = np.column_stack([
            tone + 0.04 * rng.standard_normal(len(t)),
            tone + 0.04 * rng.standard_normal(len(t)),
        ])
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "m.wav"
            mjson = Path(tmp) / "m.json"
            mp4 = Path(tmp) / "clip.mp4"
            lm.master_linear_wav(mix, tone[:sr], tone[:sr], np.zeros((sr, 2)), wav, mjson, sr=sr)
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=#060A10:s=1920x1080:r=30:d=2",
                    "-i",
                    str(wav),
                    "-c:v",
                    "libx264",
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
                    "-c:a",
                    "aac",
                    "-b:a",
                    "256k",
                    "-aac_coder",
                    "twoloop",
                    "-cutoff",
                    "20000",
                    "-shortest",
                    str(mp4),
                ],
                check=True,
            )
            res = qa.verify_mp4_master(mp4, min_aac_kbps=240)
            self.assertTrue(res["passed"], msg=str(res))
            self.assertGreaterEqual(res["audio_kbps"], 240.0)


if __name__ == "__main__":
    unittest.main()
