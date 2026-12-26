#!/usr/bin/env python3
"""
Localhost HTTP Playwright QA + 4-Shot Capture for LAB-01 (standing-wave-lab).
Mirrors Visualize Studio v5 check-studio.mjs assertions over http://127.0.0.1 so
Playwright Chromium renders the single-file offline HTML identically to Vite/Web hosting.
"""

from __future__ import annotations

import functools
import http.server
import io
import json
import socketserver
import sys
import threading
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

LAB_DIR = Path(__file__).resolve().parent
HTML_PATH = LAB_DIR / "dist" / "standing-wave-lab.html"
SHOTS_DIR = LAB_DIR / "shots"
CRITIQUE_DIR = LAB_DIR / "critique"


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass


def _img_std(png_bytes: bytes) -> float:
    arr = np.asarray(Image.open(io.BytesIO(png_bytes)).convert("RGB"), dtype=np.float32)
    return float(np.std(arr))


def run_qa() -> dict[str, Any]:
    if not HTML_PATH.exists():
        raise FileNotFoundError(f"Missing built HTML: {HTML_PATH}")

    SHOTS_DIR.mkdir(parents=True, exist_ok=True)
    CRITIQUE_DIR.mkdir(parents=True, exist_ok=True)

    handler = functools.partial(_QuietHandler, directory=str(HTML_PATH.parent))
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{port}/{HTML_PATH.name}"

    failures: list[str] = []
    warnings: list[str] = []
    report: dict[str, Any] = {"url": url, "viewports": {}}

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

            for vp_name, w, h, take_shots in (
                ("1440x900", 1440, 900, True),
                ("1280x800", 1280, 800, False),
                ("844x390", 844, 390, False),
                ("360x640", 360, 640, False),
            ):
                page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
                errs: list[str] = []
                page.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
                page.on(
                    "console",
                    lambda m: errs.append(f"console.{m.type}: {m.text}")
                    if m.type == "error"
                    else None,
                )

                page.goto(url, wait_until="load", timeout=20000)
                page.wait_for_function("() => Boolean(window.__studio)", timeout=15000)
                page.wait_for_timeout(900)

                diag = page.evaluate("() => window.__studio.diagnostics()")
                state0 = page.evaluate("() => window.__studio.state()")

                if diag.get("engineKind") != "A":
                    failures.append(f"[{vp_name}] Expected engineKind=='A', got {diag.get('engineKind')}")
                if diag.get("compileErrors"):
                    failures.append(f"[{vp_name}] compileErrors: {diag['compileErrors']}")
                if diag.get("runtimeIssues"):
                    failures.append(f"[{vp_name}] runtimeIssues: {diag['runtimeIssues']}")

                # Verify step0-light shot & non-blank canvas
                shot0 = page.screenshot(type="png")
                std0 = _img_std(shot0)
                if std0 < 8.0:
                    failures.append(f"[{vp_name}] Blank/flat canvas on step 0 (std={std0:.2f})")

                if take_shots:
                    (SHOTS_DIR / "step0-light.png").write_bytes(shot0)
                    (CRITIQUE_DIR / "step0-light.png").write_bytes(shot0)

                    # step0-dark
                    page.evaluate("() => window.__studio.setTheme('dark')")
                    page.wait_for_timeout(700)
                    shot_dark = page.screenshot(type="png")
                    (SHOTS_DIR / "step0-dark.png").write_bytes(shot_dark)
                    (CRITIQUE_DIR / "step0-dark.png").write_bytes(shot_dark)

                    # Return to light & capture all 6 steps + official mid-focus (step 2) and final-step (step 5)
                    page.evaluate("() => window.__studio.setTheme('light')")
                    page.evaluate("() => window.__studio.setMode('studio')")
                    page.wait_for_timeout(500)

                    step_states = []
                    for s_idx in range(len(diag.get("stepsMeta", []))):
                        page.evaluate("(k) => window.__studio.seekStep(k)", s_idx)
                        page.wait_for_timeout(850)
                        st = page.evaluate("() => window.__studio.state()")
                        step_states.append(
                            {
                                "step": s_idx,
                                "telemetry": st.get("telemetry"),
                                "callouts": st.get("callouts"),
                                "mode": st.get("mode"),
                            }
                        )
                        png = page.screenshot(type="png")
                        (CRITIQUE_DIR / f"step{s_idx}.png").write_bytes(png)
                        if s_idx == 2:
                            (SHOTS_DIR / "mid-focus.png").write_bytes(png)
                        if s_idx == 5:
                            (SHOTS_DIR / "final-step.png").write_bytes(png)

                        # Check callout count and viewport bounds
                        callouts = st.get("callouts") or []
                        if len(callouts) > 2:
                            failures.append(f"[{vp_name}] Step {s_idx} has {len(callouts)} callouts (>2)")
                        for c in callouts:
                            if c["x"] < 0 or c["y"] < 0 or c["x"] + c["w"] > w or c["y"] + c["h"] > h:
                                warnings.append(f"[{vp_name}] Step {s_idx} callout '{c['label']}' near/outside edge: {c}")

                    # Variant separation test: compact vs long changes f100Hz & Lx
                    page.evaluate("() => { window.__studio.seekStep(3); window.__studio.setVariant('compact'); }")
                    page.wait_for_timeout(400)
                    v_compact = page.evaluate("() => window.__studio.state().sim")
                    page.evaluate("() => window.__studio.setVariant('long')")
                    page.wait_for_timeout(400)
                    v_long = page.evaluate("() => window.__studio.state().sim")
                    if v_compact["f100Hz"] == v_long["f100Hz"]:
                        failures.append(f"[{vp_name}] Variants compact & long did not separate f100Hz")

                    # Challenge verification test (fail -> pass -> revert fail)
                    page.evaluate("() => { window.__studio.seekStep(5); window.__studio.setVariant('compact'); }")
                    page.wait_for_timeout(300)
                    page.evaluate("() => window.__studio.setSim({ Lx: 4.2, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: -5.5 })")
                    page.wait_for_timeout(200)
                    ch_fail1 = page.evaluate("() => window.__studio.state().challenge")
                    page.evaluate("() => window.__studio.setSim({ Lx: 4.2, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: -6.0 })")
                    page.wait_for_timeout(200)
                    ch_pass = page.evaluate("() => window.__studio.state().challenge")
                    page.evaluate("() => window.__studio.setSim({ Lx: 4.2, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: -5.0 })")
                    page.wait_for_timeout(200)
                    ch_revert = page.evaluate("() => window.__studio.state().challenge")

                    if ch_fail1.get("verified") is not False:
                        failures.append(f"[{vp_name}] Challenge unexpectedly verified at peqCutDb=-5.5")
                    if ch_pass.get("verified") is not True:
                        failures.append(f"[{vp_name}] Challenge failed to verify at peqCutDb=-6.0")
                    if ch_revert.get("verified") is not False:
                        failures.append(f"[{vp_name}] Challenge failed to clear verified state on revert")

                    # Mode switch test: studio -> interactive -> studio
                    page.evaluate("() => window.__studio.setMode('interactive')")
                    m_int = page.evaluate("() => window.__studio.state().mode")
                    page.evaluate("() => window.__studio.setMode('studio')")
                    m_stu = page.evaluate("() => window.__studio.state().mode")
                    if m_int != "interactive" or m_stu != "studio":
                        failures.append(f"[{vp_name}] Mode switch failed: {m_int} / {m_stu}")

                    # Lab seek determinism check
                    has_lab_seek = page.evaluate("() => typeof window.__labSeek === 'function'")
                    if not has_lab_seek:
                        failures.append(f"[{vp_name}] Missing window.__labSeek bridge")

                    report["step_states"] = step_states
                    report["variant_check"] = {
                        "compact_f100": v_compact["f100Hz"],
                        "long_f100": v_long["f100Hz"],
                    }
                    report["challenge_check"] = {
                        "at_minus_5_5": ch_fail1.get("verified"),
                        "at_minus_6_0": ch_pass.get("verified"),
                        "revert_minus_5_0": ch_revert.get("verified"),
                    }

                if errs:
                    failures.extend(f"[{vp_name}] {e}" for e in errs)

                report["viewports"][vp_name] = {
                    "canvas_std": round(std0, 2),
                    "errors": errs,
                    "mode": state0.get("mode"),
                    "telemetry": state0.get("telemetry"),
                }
                page.close()

            browser.close()
    finally:
        server.shutdown()

    report["passed"] = len(failures) == 0
    report["failures"] = failures
    report["warnings"] = warnings
    out_json = LAB_DIR / "qa_http_report.json"
    out_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    res = run_qa()
    print(json.dumps({"passed": res["passed"], "failures": res["failures"], "warnings": res["warnings"], "viewports": res["viewports"], "variant_check": res.get("variant_check"), "challenge_check": res.get("challenge_check")}, ensure_ascii=False, indent=2))
    sys.exit(0 if res["passed"] else 1)
