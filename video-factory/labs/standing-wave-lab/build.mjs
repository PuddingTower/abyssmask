#!/usr/bin/env node
// Standalone HTML Studio builder for "standing-wave-lab" (LAB-01: 3D Bedroom Standing-Wave Simulator).
//
//   node build.mjs [--out <page.html>] [--mode interactive|studio] [--voice|--no-voice]
//
import { createRequire, registerHooks } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const manifest = new URL("../../../../Users/Administrator/.local/share/visualize/package.json", import.meta.url);
const REPO_ROOT = dirname(fileURLToPath(manifest));
const localManifest = new URL("../../../package.json", import.meta.url);
const esbuild = existsSync(fileURLToPath(localManifest))
  ? createRequire(localManifest)("esbuild")
  : createRequire(manifest)("esbuild");
const { rollup } = await import(new URL("../../../node_modules/rollup/dist/es/rollup.js", import.meta.url).href);

async function bundleFileViaNodeRollup(entryPath) {
  const threeRoot = join(REPO_ROOT, "node_modules", "three");
  const entryId = resolve(entryPath);
  const resolveWithExt = (base) => {
    const candidates = [base, `${base}.ts`, `${base}.mjs`, `${base}.js`, join(base, "index.js")];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return null;
  };
  const bundle = await rollup({
    input: entryId,
    onwarn(warning, warn) {
      if (warning.code === "CIRCULAR_DEPENDENCY") return;
      warn(warning);
    },
    plugins: [
      {
        name: "node-fs-ts-resolver",
        resolveId(source, importer) {
          if (source === "three") return join(threeRoot, "build", "three.module.js");
          if (source.startsWith("three/addons/")) {
            return resolveWithExt(join(threeRoot, "examples", "jsm", source.slice("three/addons/".length)));
          }
          if (source.startsWith("three/examples/")) {
            return resolveWithExt(join(threeRoot, source.slice("three/".length)));
          }
          if (source.startsWith(".") && importer) {
            return resolveWithExt(resolve(dirname(importer), source));
          }
          return null;
        },
        load(id) {
          const code = readFileSync(id, "utf8");
          if (id.endsWith(".ts")) {
            return esbuild.transformSync(code, { loader: "ts", target: "es2022" }).code;
          }
          return code;
        },
      },
    ],
  });
  const { output } = await bundle.generate({ format: "iife", compact: true });
  await bundle.close();
  return esbuild.transformSync(output[0].code, { loader: "js", minify: true, target: "es2022" }).code;
}

// Pre-bundle Visualize Studio runtime views via Node/Rollup so esbuild.exe never hits Windows host file-filter issues
const runtimeViews = [
  "session-view.mjs",
  "learning-view.mjs",
  "speech-view.mjs",
  "tone-view.mjs",
  "cause-view.mjs",
];
const prebundled = new Map();
for (const name of runtimeViews) {
  const fullPath = resolve(join(REPO_ROOT, "src", "runtime", name));
  if (existsSync(fullPath)) {
    prebundled.set(fullPath.toLowerCase(), await bundleFileViaNodeRollup(fullPath));
  }
}
globalThis.__STUDIO_PREBUNDLED = prebundled;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "esbuild" && context.parentURL && context.parentURL.includes("visualize")) {
      return { url: "data:text/javascript,export function buildSync(opts){const p=opts.entryPoints[0].replace(/\\\\\\\\/g,'/');const k=opts.entryPoints[0].toLowerCase();const hit=globalThis.__STUDIO_PREBUNDLED.get(k);if(!hit)throw new Error('Unprebundled entry: '+p);return {outputFiles:[{text:hit}]};}", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { studioPage } = await import("../../../../Users/Administrator/.local/share/visualize/src/studio/director.mjs");
const { buildMode } = await import("../../../../Users/Administrator/.local/share/visualize/scripts/lib/presentation.mjs");

const outArg = process.argv.indexOf("--out");
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : join(HERE, "dist", "standing-wave-lab.html");

const voicePath = join(HERE, "voice.json");
const evidence = JSON.parse(readFileSync(join(HERE, "evidence.json"), "utf8"));
const muted = process.argv.includes("--no-voice") || !process.argv.includes("--voice");
const VOICE = !muted && existsSync(voicePath) ? JSON.parse(readFileSync(voicePath, "utf8")) : null;

const modelSrc = readFileSync(join(HERE, "model.mjs"), "utf8");
const engineBundle = await bundleFileViaNodeRollup(join(HERE, "scene.mjs"));

const ALL_PARTS = ["room_shell", "noise_source", "standing_wave", "node_zone", "bed_unit", "bed_listener", "peq_shaver"];

const STEPS = [
  {
    step: 0,
    tab: "Room modes",
    title: "Rigid bedroom walls trap low-frequency standing waves",
    narration:
      "When building equipment vibrates a bedroom wall near forty-one hertz, reflections reinforce into a standing wave whose half-wavelength matches the room length.",
    focus: null,
    reveal: ALL_PARTS,
    camera: { preset: "hero", zoom: 0.94 },
    sim: { freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
    callouts: [
      { target: "noise_source", label: "Structural riser vibration", place: "left" },
      { target: "standing_wave", label: "Axial standing wave", place: "top" },
    ],
    tryOut: null,
  },
  {
    step: 1,
    tab: "Corner boom",
    title: "Why the bedhead corner booms at night",
    narration:
      "At rigid walls and corners, every room mode stacks at a pressure antinode where the cosine magnitude equals one. Ears at a pillow five percent from the wall experience peak low-frequency boom.",
    focus: ["bed_listener", "bed_unit", "standing_wave"],
    accents: { bed_listener: "ember", bed_unit: "orange", standing_wave: "ember" },
    reveal: ALL_PARTS,
    camera: { preset: "corner", zoom: 1.08 },
    sim: { freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
    callouts: [
      { target: "bed_listener", label: "Corner pressure antinode", place: "bottom" },
      { target: "standing_wave", label: "Peak pressure ridge", place: "top" },
    ],
    tryOut: null,
  },
  {
    step: 2,
    tab: "Center null",
    title: "Two steps to the center hits a pressure null",
    narration:
      "At the midpoint of the room, the first axial mode crosses zero pressure. Moving the listener from five percent to fifty percent cuts ear-position level by more than ten decibels.",
    focus: ["bed_listener", "node_zone", "standing_wave"],
    accents: { bed_listener: "cobalt", node_zone: "cobalt", standing_wave: "cobalt" },
    reveal: ALL_PARTS,
    camera: { preset: "center", zoom: 0.95 },
    sim: { freqHz: 41.0, listenerXFrac: 0.50, peqCutDb: 0.0 },
    callouts: [
      { target: "bed_listener", label: "Mid-room pressure null", place: "top" },
      { target: "node_zone", label: "Zero-crossing node", place: "right" },
    ],
    tryOut: null,
  },
  {
    step: 3,
    tab: "Room length",
    title: "Longer bedrooms shift the hum to lower pitch",
    narration:
      "The first axial frequency equals sound speed divided by twice room length. Stretching the room from four point two meters to five meters drops that mode from forty point eight to thirty-four point three hertz.",
    focus: ["room_shell", "standing_wave"],
    accents: { room_shell: "cobalt", standing_wave: "orange" },
    reveal: ALL_PARTS,
    camera: { preset: "compare", zoom: 0.88 },
    sim: { listenerXFrac: 0.05, peqCutDb: 0.0 },
    callouts: [
      { target: "room_shell", label: "Room length Lx", place: "top" },
      { target: "standing_wave", label: "Shifted eigenmode", place: "bottom" },
    ],
    tryOut: null,
  },
  {
    step: 4,
    tab: "Cut-only PEQ",
    title: "Shave modal peaks with negative-gain PEQ only",
    narration:
      "High-Q parametric equalization cuts narrow pressure peaks at the bedhead safely. Boosting a null cannot undo destructive interference and only wastes headroom, so positive boost is locked to zero.",
    focus: ["peq_shaver", "bed_listener"],
    accents: { peq_shaver: "teal", bed_listener: "teal" },
    reveal: ALL_PARTS,
    camera: { preset: "peq", zoom: 1.06 },
    sim: { freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: -7.5 },
    callouts: [
      { target: "peq_shaver", label: "Cut-only PEQ (-12 to 0 dB)", place: "right" },
      { target: "bed_listener", label: "Tamed pillow level", place: "top" },
    ],
    tryOut: null,
  },
  {
    step: 5,
    tab: "Tame the hum",
    title: "Calibrate the corner peak without boosting nulls",
    narration:
      "In the compact bedroom at forty-one hertz with the listener near the wall, dial cut-only PEQ to minus six decibels or deeper to shave the corner antinode peak.",
    focus: null,
    reveal: ALL_PARTS,
    camera: { preset: "hero", zoom: 0.94 },
    sim: { freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
    callouts: [
      { target: "peq_shaver", label: "Dial PEQ <= -6 dB", place: "right" },
      { target: "bed_listener", label: "Corner ear probe", place: "left" },
    ],
    tryOut: {
      prompt: "In Compact (Lx <= 4.3 m) at 41 Hz and listener <= 0.10, set PEQ <= -6.0 dB.",
      checkSrc:
        "(sim) => sim.Lx <= 4.3 && Math.abs(sim.freqHz - 41.0) <= 0.5 && sim.listenerXFrac <= 0.10 && sim.appliedPeqDb <= -6.0",
      successText: "Verified! Corner antinode shaved by at least 6 dB with cut-only PEQ.",
    },
  },
];

let html = studioPage({
  title: (evidence.draft === true ? "Draft · " : "") + "Bedroom Standing-Wave Lab",
  about: "3D Rayleigh room eigenmodes & cut-only PEQ peak shaving",
  hint: "Drag to orbit · Scroll to zoom",
  sceneId: "standing-wave-lab",
  engine: "A",
  mode: buildMode(process.argv, "interactive"),
  muted,
  themeDefault: "light",
  controlLinkVersion: 1,
  variants: [
    {
      name: "compact",
      label: "Compact (4.2×3.3m)",
      defaults: { Lx: 4.2, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
    },
    {
      name: "long",
      label: "Long (5.0×3.8m)",
      defaults: { Lx: 5.0, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: 0.0 },
    },
  ],
  controls: [
    { id: "Lx", label: "Room length Lx", min: 2.8, max: 6.0, step: 0.1, unit: "m" },
    { id: "freqHz", label: "Hum frequency", min: 30, max: 160, step: 0.5, unit: "Hz" },
    { id: "listenerXFrac", label: "Listener x/Lx", min: 0.05, max: 0.50, step: 0.05, unit: "" },
    { id: "peqCutDb", label: "Cut-only PEQ", min: -12.0, max: 0.0, step: 0.5, unit: "dB" },
  ],
  telemetry: [
    { id: "pillowGainDb", label: "Ear Gain", formatSrc: "(s) => `${s.pillowGainDb >= 0 ? '+' : ''}${s.pillowGainDb} dB`" },
    { id: "f100Hz", label: "f(1,0,0)", formatSrc: "(s) => `${s.f100Hz} Hz`" },
    { id: "appliedPeqDb", label: "PEQ cut", formatSrc: "(s) => `${s.appliedPeqDb} dB`" },
  ],
  evidence: evidence.draft === true ? null : evidence,
  steps: STEPS,
  voice: VOICE,
  modelSrc,
  engineBundle,
});

// Expose deterministic video-capture bridge for Type C demo recording without altering interactive UX
const labSeekSnippet = `<script>
window.__labSeek = (tSec) => {
  const st = window.__studio;
  if (!st) return;
  const total = 120.0;
  const u = Math.max(0, Math.min(total, Number(tSec) || 0));
  const stepIdx = Math.min(st.steps.length - 1, Math.floor(u / 20.0));
  if (st.currentStep !== stepIdx) st.seekStep(stepIdx);
  if (stepIdx === 1) {
    const frac = Math.min(0.50, 0.05 + ((u - 20.0) / 20.0) * 0.15);
    st.setSim({ freqHz: 41.0, listenerXFrac: Number(frac.toFixed(2)), peqCutDb: 0.0 });
  } else if (stepIdx === 2) {
    const frac = Math.min(0.50, 0.05 + ((u - 40.0) / 20.0) * 0.45);
    st.setSim({ freqHz: 41.0, listenerXFrac: Number(frac.toFixed(2)), peqCutDb: 0.0 });
  } else if (stepIdx === 3) {
    const lx = 4.2 + ((u - 60.0) / 20.0) * 0.8;
    const f = Number((343.0 / (2.0 * lx)).toFixed(1));
    st.setSim({ Lx: Number(lx.toFixed(1)), freqHz: f, listenerXFrac: 0.05, peqCutDb: 0.0 });
  } else if (stepIdx === 4 || stepIdx === 5) {
    const cut = -Math.min(12.0, ((u - 80.0) / 30.0) * 9.0);
    st.setSim({ Lx: 4.2, freqHz: 41.0, listenerXFrac: 0.05, peqCutDb: Number(cut.toFixed(1)) });
  }
};
</script></body>`;
html = html.replace("</body>", labSeekSnippet);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Built ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
