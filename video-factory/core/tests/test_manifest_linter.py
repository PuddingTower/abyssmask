import unittest
from video_factory_loader import load_module

linter = load_module("video-factory/core/manifest_linter.py", "manifest_linter")


def make_valid_manifest() -> dict:
    return {
        "episode_id": "ep02_foam_myth",
        "title": "贴满波浪海绵还是听清隔壁说话？",
        "aspect": "16:9",
        "fps": 30,
        "duration_s": 148.0,
        "has_sub_150hz": True,
        "headphone_buffer_s": 4.0,
        "ab_window": {"start_s": 88.0, "end_s": 112.0, "bgm_db": "-inf"},
        "acoustic_units": ["dB(Z)", "dB(A)", "STC", "α"],
        "scenes": [
            {
                "id": "s1_hook",
                "start_s": 0.0,
                "end_s": 24.0,
                "pill_fade_lead_s": 0.30,
                "tags": ["多孔吸声 α", "2mm 门缝"],
                "subtitles": [
                    {"start_s": 0.5, "end_s": 4.2, "text": "贴满三百块波浪海绵，屋里确实没回声了。"},
                    {"start_s": 4.5, "end_s": 8.4, "text": "可隔壁电视和打呼声，几乎一分贝都没小。"},
                ],
            }
        ],
    }


class TestManifestLinter(unittest.TestCase):
    def test_valid_manifest_passes(self) -> None:
        res = linter.validate_manifest(make_valid_manifest())
        self.assertTrue(res.passed, msg=str(res.issues))
        self.assertEqual(len(res.issues), 0)
        self.assertEqual(res.stats["subtitle_count"], 2)

    def test_rejects_long_subtitle_and_english_subtitle(self) -> None:
        m = make_valid_manifest()
        m["scenes"][0]["subtitles"].append(
            {"start_s": 9.0, "end_s": 12.0, "text": "这是一句故意超过二十二个汉字长度限制的违规中文字幕测试句子"}
        )
        m["scenes"][0]["subtitles"].append(
            {"start_s": 12.5, "end_s": 15.0, "text": "English subtitle not allowed"}
        )
        res = linter.validate_manifest(m)
        codes = {i.code for i in res.issues}
        self.assertFalse(res.passed)
        self.assertIn("SUBTITLE_TOO_LONG", codes)
        self.assertIn("ENGLISH_SUBTITLE_FORBIDDEN", codes)

    def test_rejects_short_headphone_buffer_and_pill_ghosting(self) -> None:
        m = make_valid_manifest()
        m["headphone_buffer_s"] = 2.8
        m["scenes"][0]["pill_fade_lead_s"] = 0.10
        m["scenes"][0]["tags"] = ["标签1", "标签2", "标签3", "标签4"]
        res = linter.validate_manifest(m)
        codes = {i.code for i in res.issues}
        self.assertIn("HEADPHONE_BUFFER_TOO_SHORT", codes)
        self.assertIn("PILL_FADE_LEAD_TOO_SHORT", codes)
        self.assertIn("TOO_MANY_TAGS", codes)

    def test_rejects_medical_retaliation_and_marketing_claims(self) -> None:
        m = make_valid_manifest()
        m["scenes"][0]["subtitles"][0]["text"] = "这个音频能治愈耳鸣并且降噪90%"
        m["scenes"][0]["subtitles"][1]["text"] = "实在不行就买个震楼器反击楼上"
        res = linter.validate_manifest(m)
        codes = {i.code for i in res.issues}
        self.assertIn("FORBIDDEN_COMPLIANCE_CLAIM", codes)
        self.assertIn("UNWEIGHTED_PERCENT_CLAIM", codes)


if __name__ == "__main__":
    unittest.main()
