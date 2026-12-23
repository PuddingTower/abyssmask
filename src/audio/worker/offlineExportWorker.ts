import { AbyssDspCore, type DspControlSnapshot } from '../dsp/abyssDspCore';
import { FastRng } from '../dsp/primitives';

interface FileSystemSyncAccessHandleLike {
  write(buffer: ArrayBufferView, options?: { at?: number }): number;
  truncate(newSize: number): void;
  flush(): void;
  close(): void;
}

interface WorkerFileHandleWithSync extends Omit<FileSystemFileHandle, 'createSyncAccessHandle'> {
  createSyncAccessHandle?: () => Promise<FileSystemSyncAccessHandleLike>;
}

type ExportWorkerInbound =
  | {
      type: 'init';
      mode: 'm4a' | 'wav';
      tempFileName: string;
      totalFrames: number;
      sampleRate: number;
      snapshot: DspControlSnapshot;
      seed?: number;
    }
  | {
      type: 'render-chunk';
      chunkIndex: number;
      startFrame: number;
      frameCount: number;
    }
  | {
      type: 'write-opfs';
      id: number;
      position: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'close-opfs';
    };

interface WorkerRenderState {
  sr: number;
  mode: 'm4a' | 'wav';
  totalFrames: number;
  core: AbyssDspCore;
  ditherRng: FastRng;
  blockL: Float32Array;
  blockR: Float32Array;
  syncHandle: FileSystemSyncAccessHandleLike | null;
  useOpfs: boolean;
  writtenBytes: number;
}

const SLICE_FRAMES = 4096;
let state: WorkerRenderState | null = null;

function createWavHeader(dataByteLength: number, sr: number): Uint8Array {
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

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<ExportWorkerInbound>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  navigator?: Navigator;
};

workerScope.onmessage = async (ev: MessageEvent<ExportWorkerInbound>) => {
  const msg = ev.data;
  if (!msg || !msg.type) return;

  if (msg.type === 'init') {
    const sr = msg.sampleRate || 48000;
    let syncHandle: FileSystemSyncAccessHandleLike | null = null;
    let useOpfs = false;

    try {
      if (workerScope.navigator?.storage && typeof workerScope.navigator.storage.getDirectory === 'function') {
        const root = await workerScope.navigator.storage.getDirectory();
        const fh = (await root.getFileHandle(msg.tempFileName, {
          create: true
        })) as WorkerFileHandleWithSync;
        if (typeof fh.createSyncAccessHandle === 'function') {
          syncHandle = await fh.createSyncAccessHandle();
          syncHandle.truncate(0);
          useOpfs = true;
        }
      }
    } catch {
      useOpfs = false;
      syncHandle = null;
    }

    const core = new AbyssDspCore(sr, msg.seed ?? 0x41425953);
    core.applySnapshot({
      ...msg.snapshot,
      offlineMode: true,
      offlineTotalFrames: msg.totalFrames,
      offlineSuppressAlarm: true,
      immediate: true
    });
    core.warmup(256);

    if (msg.mode === 'wav' && useOpfs && syncHandle) {
      const hdr = createWavHeader(msg.totalFrames * 4, sr);
      syncHandle.write(hdr, { at: 0 });
    }

    state = {
      sr,
      mode: msg.mode,
      totalFrames: msg.totalFrames,
      core,
      ditherRng: new FastRng(0x99aabbcc),
      blockL: new Float32Array(SLICE_FRAMES),
      blockR: new Float32Array(SLICE_FRAMES),
      syncHandle,
      useOpfs,
      writtenBytes: msg.mode === 'wav' ? 44 : 0
    };

    workerScope.postMessage({ type: 'ready', useOpfs });
    return;
  }

  if (msg.type === 'write-opfs' && state) {
    if (state.useOpfs && state.syncHandle) {
      const view = new Uint8Array(msg.buffer);
      state.syncHandle.write(view, { at: msg.position });
      state.writtenBytes = Math.max(state.writtenBytes, msg.position + view.byteLength);
    }
    workerScope.postMessage({ type: 'write-ack', id: msg.id, writtenBytes: state.writtenBytes });
    return;
  }

  if (msg.type === 'render-chunk' && state) {
    const { startFrame, frameCount, chunkIndex } = msg;
    const { core, blockL, blockR, ditherRng } = state;

    if (state.mode === 'm4a') {
      const planarF32 = new Float32Array(frameCount * 2);
      const outLeft = planarF32.subarray(0, frameCount);
      const outRight = planarF32.subarray(frameCount, frameCount * 2);

      let offset = 0;
      while (offset < frameCount) {
        const n = Math.min(SLICE_FRAMES, frameCount - offset);
        core.renderBlock(blockL, blockR, n);
        outLeft.set(blockL.subarray(0, n), offset);
        outRight.set(blockR.subarray(0, n), offset);
        offset += n;
      }

      workerScope.postMessage(
        {
          type: 'chunk-planar',
          chunkIndex,
          startFrame,
          frameCount,
          buffer: planarF32.buffer
        },
        [planarF32.buffer]
      );
    } else {
      const pcm16 = new Int16Array(frameCount * 2);
      let offset = 0;
      while (offset < frameCount) {
        const n = Math.min(SLICE_FRAMES, frameCount - offset);
        core.renderBlock(blockL, blockR, n);
        for (let i = 0; i < n; i++) {
          // TPDF 16-bit dither for ultra-clean -13 ~ -24 dB deep-sleep valleys
          const dL = (ditherRng.next01() - ditherRng.next01()) / 32768;
          const dR = (ditherRng.next01() - ditherRng.next01()) / 32768;
          const idx = (offset + i) * 2;
          pcm16[idx] = Math.max(-32768, Math.min(32767, Math.round((blockL[i] + dL) * 32767)));
          pcm16[idx + 1] = Math.max(-32768, Math.min(32767, Math.round((blockR[i] + dR) * 32767)));
        }
        offset += n;
      }

      if (state.useOpfs && state.syncHandle) {
        const byteView = new Uint8Array(pcm16.buffer);
        const pos = 44 + startFrame * 4;
        state.syncHandle.write(byteView, { at: pos });
        state.writtenBytes = Math.max(state.writtenBytes, pos + byteView.byteLength);
        workerScope.postMessage({
          type: 'chunk-wav-written',
          chunkIndex,
          writtenBytes: state.writtenBytes
        });
      } else {
        workerScope.postMessage(
          {
            type: 'chunk-wav-mem',
            chunkIndex,
            buffer: pcm16.buffer
          },
          [pcm16.buffer]
        );
      }
    }
    return;
  }

  if (msg.type === 'close-opfs') {
    const finalBytes = state ? state.writtenBytes : 0;
    try {
      if (state?.syncHandle) {
        state.syncHandle.flush();
        state.syncHandle.close();
        state.syncHandle = null;
      }
    } catch {
      // Ignore close errors
    }
    workerScope.postMessage({ type: 'closed', finalBytes });
  }
};
