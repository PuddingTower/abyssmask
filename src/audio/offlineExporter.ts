/// <reference types="vite/client" />
import { Muxer, StreamTarget } from 'mp4-muxer';
import {
  normalizeSceneId,
  type ExportProgress,
  type HardwareProfile,
  type LayerMix,
  type NatureMix,
  type PeqBand,
  type SleepScheduleConfig
} from '../types';
import { resolveNightTimeline } from './curveMath';
import type { DspControlSnapshot } from './dsp/abyssDspCore';
import OfflineExportWorker from './worker/offlineExportWorker.ts?worker';

const SAMPLE_RATE = 48000;
const CHUNK_SEC = 10;
const CHUNK_FRAMES = SAMPLE_RATE * CHUNK_SEC; // 480,000 frames (3.84 MB planar f32)
const MAX_WAV_SEC = 3600; // 60 min cap to strictly avoid 4 GiB RIFF 32-bit overflow

export type ExportAnchorMode = 'sleepTime' | 'now';

export interface ExportNightAudioOptions {
  durationSec: number;
  config: SleepScheduleConfig;
  hardwareProfile: HardwareProfile;
  layerMix: LayerMix;
  peqBands: PeqBand[];
  natureMix?: NatureMix;
  curtainClose?: number;
  weatherIntensity?: number;
  /**
   * Timeline anchor strategy:
   * - `'sleepTime'` (DEFAULT): Anchors export start to `config.sleepTime` (e.g. 23:00), guaranteeing
   *   that exporting 8h audio during daytime (e.g. 14:00) still renders the complete 05:16->06:15
   *   quintic morning ramp and anti-footstep shield (fixes BLOCKER-2!).
   * - `'now'`: Anchors export start to `Date.now()`.
   */
  anchorMode?: ExportAnchorMode;
  referenceNowMs?: number;
  onProgress: (p: ExportProgress) => void;
}

/**
 * Resolves the wall-clock anchor timestamp for offline night export.
 */
export function resolveExportStartWallMs(
  config: SleepScheduleConfig,
  anchorMode: ExportAnchorMode = 'sleepTime',
  referenceNowMs: number = Date.now()
): number {
  const safeNow = Number.isFinite(referenceNowMs) ? referenceNowMs : Date.now();
  if (anchorMode === 'now') {
    return safeNow;
  }

  const parts = (config.sleepTime || '23:00').trim().split(':');
  const rawH = Number.parseInt(parts[0] ?? '23', 10);
  const rawM = Number.parseInt(parts[1] ?? '0', 10);
  const h = Number.isFinite(rawH) && rawH >= 0 && rawH <= 23 ? rawH : 23;
  const m = Number.isFinite(rawM) && rawM >= 0 && rawM <= 59 ? rawM : 0;

  const d = new Date(safeNow);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

async function sweepStaleOpfsTempFiles(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
  try {
    const root = await navigator.storage.getDirectory();
    const dirAny = root as unknown as { keys?: () => AsyncIterable<string> };
    if (typeof dirAny.keys === 'function') {
      for await (const name of dirAny.keys()) {
        if (name.startsWith('abyssmask-tmp-')) {
          try {
            await root.removeEntry(name);
          } catch {
            // Ignore locked active handle
          }
        }
      }
    }
  } catch {
    // Ignore OPFS enumeration errors
  }
}

function buildWavHeaderBuffer(dataByteLength: number, sr: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  v.setUint32(4, Math.min(0xffffffff, 36 + dataByteLength), true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  writeStr(36, 'data');
  v.setUint32(40, Math.min(0xffffffff, dataByteLength), true);
  return new Uint8Array(buf);
}

class MemoryRandomAccessSink {
  private chunks: { position: number; data: Uint8Array }[] = [];
  private totalSize = 0;

  public write(data: Uint8Array, position: number): void {
    const copy = data.slice();
    this.chunks.push({ position, data: copy });
    this.totalSize = Math.max(this.totalSize, position + copy.byteLength);
  }

  public toBlob(mimeType: string): Blob {
    const out = new Uint8Array(this.totalSize);
    for (const c of this.chunks) {
      out.set(c.data, c.position);
    }
    this.chunks = [];
    return new Blob([out], { type: mimeType });
  }

  public get size(): number {
    return this.totalSize;
  }
}

async function detectAacWebCodecs(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return false;
  }
  try {
    const res = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 2,
      bitrate: 128_000
    });
    return Boolean(res.supported);
  } catch {
    return false;
  }
}

/**
 * Streams 10-second chunks inside `OfflineExportWorker` (powered directly by `AbyssDspCore`,
 * bit-identical to the real-time AudioWorklet!) -> OPFS SyncAccessHandle + WebCodecs AAC (.m4a)
 * or 16-bit TPDF-dithered WAV streaming fallback (<50 MB peak RAM).
 */
export async function exportNightAudio(options: ExportNightAudioOptions): Promise<ExportProgress> {
  const {
    durationSec,
    config,
    hardwareProfile,
    layerMix,
    peqBands,
    natureMix,
    curtainClose = 0,
    weatherIntensity = 0.65,
    anchorMode = 'sleepTime',
    referenceNowMs,
    onProgress
  } = options;

  await sweepStaleOpfsTempFiles();

  const useM4a = await detectAacWebCodecs();
  const backend: 'webcodecs-m4a' | 'wav-stream' = useM4a ? 'webcodecs-m4a' : 'wav-stream';

  const wavWasCapped = !useM4a && durationSec > MAX_WAV_SEC;
  const effectiveSec = useM4a
    ? Math.max(5, Math.min(durationSec, 12 * 3600))
    : Math.max(5, Math.min(durationSec, MAX_WAV_SEC));

  const totalFrames = Math.floor(effectiveSec * SAMPLE_RATE);
  const totalChunks = Math.ceil(totalFrames / CHUNK_FRAMES);
  const ext = useM4a ? 'm4a' : 'wav';
  const durationTag =
    effectiveSec >= 3600
      ? `${Math.round(effectiveSec / 3600)}h`
      : `${Math.round(effectiveSec / 60)}min`;
  const sleepPod = normalizeSceneId(config.sleepScene);
  const shieldPod = normalizeSceneId(config.shieldScene);
  const fileName =
    !config.autoMorphShieldScene || sleepPod === shieldPod
      ? `AbyssMask-${sleepPod}-${durationTag}.${ext}`
      : `AbyssMask-${sleepPod}-to-${shieldPod}-${durationTag}.${ext}`;
  const tempFileName = `abyssmask-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  onProgress({
    active: true,
    stage: wavWasCapped
      ? '初始化 WAV 回退流（无 WebCodecs，已自动限 60 分钟防 4GB RIFF 溢出）…'
      : useM4a
        ? '正在初始化同源物理建模引擎与 WebCodecs AAC 磁盘流…'
        : '正在初始化同源物理建模 16-bit TPDF WAV 流式合成器…',
    percent: 1,
    backend,
    fileName
  });

  // Anchor timeline to config.sleepTime by default so daytime exports include 06:00 ramp & shield!
  const startWallMs = resolveExportStartWallMs(config, anchorMode, referenceNowMs);
  const resolvedTimeline = resolveNightTimeline(startWallMs, config);
  const compressPreview = effectiveSec <= 300;

  const snapshot: DspControlSnapshot = {
    config,
    resolvedTimeline,
    hardwareProfile,
    layerMix,
    peqBands,
    natureMix: natureMix ?? {},
    curtainClose,
    weatherIntensity,
    offlineMode: true,
    offlineTotalFrames: totalFrames,
    offlineCompressPreview: compressPreview,
    offlineSuppressAlarm: true,
    immediate: true
  };

  const worker = new OfflineExportWorker();
  let useOpfs = false;

  const sendWorkerReq = <T>(
    payload: Record<string, unknown>,
    transfer: Transferable[] = [],
    expectType: string
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const onMsg = (ev: MessageEvent) => {
        if (ev.data?.type === expectType) {
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          resolve(ev.data as T);
        }
      };
      const onErr = (err: ErrorEvent) => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
        reject(new Error(err.message || '离线渲染 Worker 异常'));
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage(payload, transfer);
    });

  try {
    const readyRes = await sendWorkerReq<{ type: 'ready'; useOpfs: boolean }>(
      {
        type: 'init',
        mode: useM4a ? 'm4a' : 'wav',
        tempFileName,
        totalFrames,
        sampleRate: SAMPLE_RATE,
        snapshot
      },
      [],
      'ready'
    );
    useOpfs = readyRes.useOpfs;

    let finalBlob: Blob | null = null;
    let totalBytesWritten = 0;

    if (useM4a) {
      let writeSeq = 0;
      let opfsWriteChain = Promise.resolve();
      const memSink = useOpfs ? null : new MemoryRandomAccessSink();

      const muxer = new Muxer({
        target: new StreamTarget({
          chunked: true,
          chunkSize: 1024 * 1024,
          onData: (data: Uint8Array, position: number) => {
            if (useOpfs) {
              const copyBuf = data.slice().buffer;
              const reqId = ++writeSeq;
              opfsWriteChain = opfsWriteChain.then(async () => {
                const ack = await sendWorkerReq<{
                  type: 'write-ack';
                  id: number;
                  writtenBytes: number;
                }>({ type: 'write-opfs', id: reqId, position, buffer: copyBuf }, [copyBuf], 'write-ack');
                totalBytesWritten = ack.writtenBytes;
              });
            } else if (memSink) {
              memSink.write(data, position);
              totalBytesWritten = memSink.size;
            }
          }
        }),
        audio: {
          codec: 'aac',
          numberOfChannels: 2,
          sampleRate: SAMPLE_RATE
        },
        fastStart: false
      });

      let encoderErr: Error | null = null;
      const encoder = new AudioEncoder({
        output: (chunk, meta) => {
          muxer.addAudioChunk(chunk, meta);
        },
        error: (e) => {
          encoderErr = e instanceof Error ? e : new Error(String(e));
        }
      });

      encoder.configure({
        codec: 'mp4a.40.2',
        sampleRate: SAMPLE_RATE,
        numberOfChannels: 2,
        bitrate: 128_000
      });

      const subSliceMax = SAMPLE_RATE; // 1.0s AudioData slices

      for (let c = 0; c < totalChunks; c++) {
        if (encoderErr) throw encoderErr;
        const startFrame = c * CHUNK_FRAMES;
        const frameCount = Math.min(CHUNK_FRAMES, totalFrames - startFrame);

        const rendered = await sendWorkerReq<{
          type: 'chunk-planar';
          buffer: ArrayBuffer;
          frameCount: number;
        }>({ type: 'render-chunk', chunkIndex: c, startFrame, frameCount }, [], 'chunk-planar');

        const planar = new Float32Array(rendered.buffer);
        const leftFull = planar.subarray(0, frameCount);
        const rightFull = planar.subarray(frameCount, frameCount * 2);

        for (let off = 0; off < frameCount; off += subSliceMax) {
          if (encoderErr) throw encoderErr;
          const nFrames = Math.min(subSliceMax, frameCount - off);
          const slicePlanar = new Float32Array(nFrames * 2);
          slicePlanar.set(leftFull.subarray(off, off + nFrames), 0);
          slicePlanar.set(rightFull.subarray(off, off + nFrames), nFrames);

          const timestampUs = Math.round(((startFrame + off) * 1_000_000) / SAMPLE_RATE);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate: SAMPLE_RATE,
            numberOfFrames: nFrames,
            numberOfChannels: 2,
            timestamp: timestampUs,
            data: slicePlanar
          });
          encoder.encode(audioData);
          audioData.close();

          if (encoder.encodeQueueSize > 14) {
            await new Promise<void>((r) => setTimeout(r, 4));
          }
        }

        await opfsWriteChain;

        const pct = Math.min(96, Math.round(((c + 1) / totalChunks) * 95));
        onProgress({
          active: true,
          stage: `WebCodecs AAC 物理合成封装中 (${c + 1}/${totalChunks} 块 · ${(totalBytesWritten / (1024 * 1024)).toFixed(1)} MB)`,
          percent: pct,
          backend,
          doneBytes: totalBytesWritten,
          fileName
        });
      }

      await encoder.flush();
      if (encoderErr) throw encoderErr;
      encoder.close();
      muxer.finalize();
      await opfsWriteChain;

      const closed = await sendWorkerReq<{ type: 'closed'; finalBytes: number }>(
        { type: 'close-opfs' },
        [],
        'closed'
      );

      if (useOpfs) {
        totalBytesWritten = closed.finalBytes;
        const root = await navigator.storage.getDirectory();
        const fh = await root.getFileHandle(tempFileName);
        finalBlob = await fh.getFile();
      } else if (memSink) {
        finalBlob = memSink.toBlob('audio/mp4');
        totalBytesWritten = finalBlob.size;
      }
    } else {
      // 16-bit Stereo TPDF WAV Streaming Fallback
      const wavParts: BlobPart[] = useOpfs ? [] : [buildWavHeaderBuffer(totalFrames * 4, SAMPLE_RATE)];

      for (let c = 0; c < totalChunks; c++) {
        const startFrame = c * CHUNK_FRAMES;
        const frameCount = Math.min(CHUNK_FRAMES, totalFrames - startFrame);

        if (useOpfs) {
          const res = await sendWorkerReq<{ type: 'chunk-wav-written'; writtenBytes: number }>(
            { type: 'render-chunk', chunkIndex: c, startFrame, frameCount },
            [],
            'chunk-wav-written'
          );
          totalBytesWritten = res.writtenBytes;
        } else {
          const res = await sendWorkerReq<{ type: 'chunk-wav-mem'; buffer: ArrayBuffer }>(
            { type: 'render-chunk', chunkIndex: c, startFrame, frameCount },
            [],
            'chunk-wav-mem'
          );
          wavParts.push(new Uint8Array(res.buffer));
          totalBytesWritten += res.buffer.byteLength;
        }

        const pct = Math.min(96, Math.round(((c + 1) / totalChunks) * 95));
        const capHint = wavWasCapped ? ' · 已限 60m 防 4GB 溢出' : '';
        onProgress({
          active: true,
          stage: `WAV 16-bit TPDF 流式合成中 (${c + 1}/${totalChunks} 块${capHint})`,
          percent: pct,
          backend,
          doneBytes: totalBytesWritten,
          fileName
        });
      }

      const closed = await sendWorkerReq<{ type: 'closed'; finalBytes: number }>(
        { type: 'close-opfs' },
        [],
        'closed'
      );

      if (useOpfs) {
        totalBytesWritten = closed.finalBytes;
        const root = await navigator.storage.getDirectory();
        const fh = await root.getFileHandle(tempFileName);
        finalBlob = await fh.getFile();
      } else {
        finalBlob = new Blob(wavParts, { type: 'audio/wav' });
        totalBytesWritten = finalBlob.size;
      }
    }

    if (!finalBlob) {
      throw new Error('未能生成导出音频数据');
    }

    const dlUrl = URL.createObjectURL(finalBlob);
    if (typeof document !== 'undefined') {
      const anchor = document.createElement('a');
      anchor.href = dlUrl;
      anchor.download = fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }

    await new Promise<void>((r) => setTimeout(r, 350));
    setTimeout(async () => {
      URL.revokeObjectURL(dlUrl);
      if (useOpfs && navigator.storage?.getDirectory) {
        try {
          const root = await navigator.storage.getDirectory();
          await root.removeEntry(tempFileName);
        } catch {
          // Ignore if already removed
        }
      }
    }, 3000);

    const doneState: ExportProgress = {
      active: false,
      stage: wavWasCapped
        ? `已完成 60 分钟 WAV 导出（防 4GB RIFF 溢出上限）：${fileName}`
        : `导出完成：${fileName} (${(finalBlob.size / (1024 * 1024)).toFixed(1)} MB)`,
      percent: 100,
      backend,
      doneBytes: finalBlob.size,
      fileName
    };
    onProgress(doneState);
    return doneState;
  } catch (err) {
    if (useOpfs && typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      try {
        worker.postMessage({ type: 'close-opfs' });
        await new Promise<void>((r) => setTimeout(r, 60));
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(tempFileName);
      } catch {
        // Ignore cleanup failure
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    const errState: ExportProgress = {
      active: false,
      stage: '离线导出失败',
      percent: 0,
      backend,
      error: message
    };
    onProgress(errState);
    return errState;
  } finally {
    worker.terminate();
  }
}
