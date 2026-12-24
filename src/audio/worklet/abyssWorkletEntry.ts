import type { NatureMix } from '../../types';
import { AbyssDspCore, type DspControlSnapshot } from '../dsp/abyssDspCore';

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options?: unknown) => AudioWorkletProcessor
): void;

declare const sampleRate: number;
declare const currentTime: number;

type WorkletInboundMessage =
  | { type: 'snapshot'; snapshot: DspControlSnapshot }
  | { type: 'nature-mix'; mix: NatureMix; immediate?: boolean }
  | { type: 'occlusion'; curtainClose: number; immediate?: boolean }
  | { type: 'footstep-demo' }
  | { type: 'alarm-preview' }
  | { type: 'alarm-stop' }
  | { type: 'alarm-snooze'; minutes?: number }
  | { type: 'sweep'; active: boolean; freqHz?: number }
  | { type: 'stop' };

/**
 * Ultra-Thin Zero-Divergence AudioWorklet Shell ('abyss-mask-processor').
 * Delegates 100% of physical modeling, FDN reverb, 4-stage quintic curve progression,
 * curtain occlusion, continuous progressive wake alarm, post-curve Anti-ErP, and 5ms true-peak
 * limiting to `AbyssDspCore`.
 */
class AbyssMaskWorkletProcessor extends AudioWorkletProcessor {
  private readonly core: AbyssDspCore;
  private readonly sr: number;
  private framesSinceHeartbeat = 0;
  private lastAlarmRinging = false;
  private alive = true;

  constructor(options?: unknown) {
    super(options);
    this.sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;
    this.core = new AbyssDspCore(this.sr);

    this.port.onmessage = (ev: MessageEvent<WorkletInboundMessage>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case 'snapshot':
          this.core.applySnapshot(msg.snapshot);
          break;
        case 'nature-mix':
          this.core.setNatureMix(msg.mix, Boolean(msg.immediate));
          break;
        case 'occlusion':
          this.core.setOcclusion(msg.curtainClose, Boolean(msg.immediate));
          break;
        case 'footstep-demo':
          this.core.triggerFootstepDemo();
          break;
        case 'alarm-preview':
          this.core.triggerAlarmPreview();
          this.emitHeartbeat();
          break;
        case 'alarm-stop':
          this.core.stopAlarm();
          this.emitHeartbeat();
          break;
        case 'alarm-snooze':
          this.core.snoozeAlarm(msg.minutes ?? 5);
          this.emitHeartbeat();
          break;
        case 'sweep':
          this.core.setSweep(Boolean(msg.active), msg.freqHz);
          break;
        case 'stop':
          this.alive = false;
          break;
      }
    };
  }

  private emitHeartbeat(): void {
    const telemetry = this.core.getTelemetry();
    this.lastAlarmRinging = telemetry.alarmRinging;
    const audioTime =
      typeof currentTime === 'number' && Number.isFinite(currentTime)
        ? currentTime
        : telemetry.audioTimeSec;
    this.port.postMessage({
      type: 'heartbeat',
      audioTime,
      telemetry
    });
  }

  public process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false;

    const outBus = outputs[0];
    if (!outBus || outBus.length === 0) return true;

    const outL = outBus[0];
    const outR = outBus.length > 1 ? outBus[1] : outL;
    const frames = outL.length;

    const inBus = inputs[0];
    const extL = inBus && inBus.length > 0 ? inBus[0] : undefined;
    const extR = inBus && inBus.length > 1 ? inBus[1] : extL;

    this.core.renderBlock(outL, outR, frames, extL, extR);
    if (outR === outL && outBus.length > 1) {
      outBus[1].set(outL);
    }

    this.framesSinceHeartbeat += frames;
    const ringingNow = this.core.isAlarmRinging;
    if (ringingNow !== this.lastAlarmRinging || this.framesSinceHeartbeat >= this.sr) {
      this.framesSinceHeartbeat = 0;
      this.emitHeartbeat();
    }

    return true;
  }
}

registerProcessor('abyss-mask-processor', AbyssMaskWorkletProcessor);
