#!/usr/bin/env python3
"""Static manifest linter enforcing ADHD density, headphone buffer, and acoustic compliance."""

from __future__ import annotations

import json
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

MAX_CJK_SUBTITLE_CHARS = 22
MAX_TAGS_PER_SCENE = 3
MIN_HEADPHONE_BUFFER_S = 4.0
MIN_PILL_FADE_LEAD_S = 0.25

ALLOWED_ACOUSTIC_UNITS = {"dB(Z)", "dB(A)", "dBFS", "dBTP", "LUFS", "STC", "R(f)", "α"}

FORBIDDEN_COMPLIANCE_PATTERNS = (
    re.compile(r"(治愈|治疗|根治|疗效|临床改善).{0,6}(耳鸣|失眠|ADHD|多动症|听力)"),
    re.compile(r"(震楼器|共振音响|反击楼上|报复邻居)"),
)
UNWEIGHTED_PERCENT_RE = re.compile(r"(降噪|隔音|消除噪音)\s*\d+\s*%")
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
LATIN_WORDS_RE = re.compile(r"[A-Za-z]{3,}")


@dataclass(frozen=True)
class LintIssue:
    code: str
    severity: str
    path: str
    message: str


@dataclass(frozen=True)
class LintResult:
    passed: bool
    issues: list[LintIssue]
    stats: dict[str, Any]


def _is_english_subtitle(text: str) -> bool:
    cjk_count = len(CJK_RE.findall(text))
    latin_words = LATIN_WORDS_RE.findall(text)
    return cjk_count == 0 and len(latin_words) >= 2


def validate_manifest(manifest: dict[str, Any]) -> LintResult:
    issues: list[LintIssue] = []

    if manifest.get("has_sub_150hz", False):
        buf = float(manifest.get("headphone_buffer_s", 0.0))
        if buf < MIN_HEADPHONE_BUFFER_S:
            issues.append(
                LintIssue(
                    code="HEADPHONE_BUFFER_TOO_SHORT",
                    severity="BLOCKER",
                    path="headphone_buffer_s",
                    message=f"Sub-150Hz episode requires headphone_buffer_s >= {MIN_HEADPHONE_BUFFER_S}s, got {buf}s.",
                )
            )

    ab = manifest.get("ab_window") or {}
    if ab and ab.get("bgm_db") != "-inf":
        issues.append(
            LintIssue(
                code="AB_WINDOW_BGM_NOT_MUTED",
                severity="BLOCKER",
                path="ab_window.bgm_db",
                message="A/B blind-test window must declare bgm_db == '-inf'.",
            )
        )

    units = manifest.get("acoustic_units") or []
    if not units or any(u not in ALLOWED_ACOUSTIC_UNITS for u in units):
        issues.append(
            LintIssue(
                code="INVALID_ACOUSTIC_UNITS",
                severity="BLOCKER",
                path="acoustic_units",
                message=f"acoustic_units must be non-empty subset of {sorted(ALLOWED_ACOUSTIC_UNITS)}.",
            )
        )

    subtitle_lengths: list[int] = []
    max_tags = 0
    for s_idx, scene in enumerate(manifest.get("scenes", [])):
        s_path = f"scenes[{s_idx}]"
        tags = scene.get("tags", [])
        max_tags = max(max_tags, len(tags))
        if len(tags) > MAX_TAGS_PER_SCENE:
            issues.append(
                LintIssue(
                    code="TOO_MANY_TAGS",
                    severity="BLOCKER",
                    path=f"{s_path}.tags",
                    message=f"Scene has {len(tags)} tags (limit {MAX_TAGS_PER_SCENE}).",
                )
            )

        fade_lead = float(scene.get("pill_fade_lead_s", 0.0))
        if fade_lead < MIN_PILL_FADE_LEAD_S:
            issues.append(
                LintIssue(
                    code="PILL_FADE_LEAD_TOO_SHORT",
                    severity="BLOCKER",
                    path=f"{s_path}.pill_fade_lead_s",
                    message=f"pill_fade_lead_s={fade_lead}s < {MIN_PILL_FADE_LEAD_S}s risks cross-cut pill ghosting.",
                )
            )

        for sub_idx, sub in enumerate(scene.get("subtitles", [])):
            text = str(sub.get("text", "")).strip()
            sub_path = f"{s_path}.subtitles[{sub_idx}]"
            if _is_english_subtitle(text):
                issues.append(
                    LintIssue(
                        code="ENGLISH_SUBTITLE_FORBIDDEN",
                        severity="BLOCKER",
                        path=sub_path,
                        message=f"English subtitle forbidden by ADHD gate: {text!r}",
                    )
                )
            char_len = len(text)
            subtitle_lengths.append(char_len)
            if char_len > MAX_CJK_SUBTITLE_CHARS:
                issues.append(
                    LintIssue(
                        code="SUBTITLE_TOO_LONG",
                        severity="BLOCKER",
                        path=sub_path,
                        message=f"Subtitle length {char_len} > {MAX_CJK_SUBTITLE_CHARS}: {text!r}",
                    )
                )
            for pat in FORBIDDEN_COMPLIANCE_PATTERNS:
                if pat.search(text):
                    issues.append(
                        LintIssue(
                            code="FORBIDDEN_COMPLIANCE_CLAIM",
                            severity="BLOCKER",
                            path=sub_path,
                            message=f"Compliance violation matched {pat.pattern!r} in {text!r}",
                        )
                    )
            if UNWEIGHTED_PERCENT_RE.search(text):
                issues.append(
                    LintIssue(
                        code="UNWEIGHTED_PERCENT_CLAIM",
                        severity="BLOCKER",
                        path=sub_path,
                        message=f"Unweighted percentage acoustic claim forbidden: {text!r}",
                    )
                )

    stats = {
        "scene_count": len(manifest.get("scenes", [])),
        "subtitle_count": len(subtitle_lengths),
        "max_subtitle_chars": max(subtitle_lengths, default=0),
        "avg_subtitle_chars": round(sum(subtitle_lengths) / max(len(subtitle_lengths), 1), 2),
        "max_tags_per_scene": max_tags,
    }
    return LintResult(passed=len(issues) == 0, issues=issues, stats=stats)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python video-factory/core/manifest_linter.py <episode.manifest.json>", file=sys.stderr)
        return 2
    manifest_path = Path(sys.argv[1])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    result = validate_manifest(manifest)
    payload = {
        "passed": result.passed,
        "stats": result.stats,
        "issues": [asdict(i) for i in result.issues],
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if result.passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
