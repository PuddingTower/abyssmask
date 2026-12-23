/**
 * Decodes user-imported local 3A ambient stems (.m4a / .wav / .mp3 / .flac)
 * and computes safe AAC gapless loop boundaries (skipping encoder priming silence and tail padding).
 */
export async function loadCustomStem(
  ctx: AudioContext,
  file: File
): Promise<{ buffer: AudioBuffer; loopStart: number; loopEnd: number; name: string }> {
  if (!file) {
    throw new Error('未选择音频文件');
  }

  const rawBytes = await file.arrayBuffer();
  if (!rawBytes || rawBytes.byteLength === 0) {
    throw new Error('音频文件内容为空');
  }

  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(rawBytes.slice(0));
  } catch {
    throw new Error(`无法解码音频文件 "${file.name}"，请使用标准 .m4a / .wav / .mp3 格式`);
  }

  const duration = decoded.duration;
  if (!Number.isFinite(duration) || duration <= 0.15) {
    throw new Error('音频时长过短，请导入至少 1 秒以上的环境音素材');
  }

  // When > 5s, trim 80 ms leading AAC priming gap and 120 ms trailing padding frames.
  let loopStart = 0;
  let loopEnd = duration;
  if (duration > 5) {
    loopStart = 0.08;
    loopEnd = Math.max(loopStart + 0.5, duration - 0.12);
  }

  // Apply an unobtrusive 20 ms equal-slope boundary micro-blend inside the pre-loopStart margin
  // when duration > 5s so arbitrary non-zero-crossed recordings loop without clicks.
  const sr = decoded.sampleRate;
  const startIdx = Math.floor(loopStart * sr);
  const endIdx = Math.min(decoded.length, Math.floor(loopEnd * sr));
  const fadeSamples = Math.min(Math.floor(0.02 * sr), startIdx, Math.floor((endIdx - startIdx) * 0.1));

  if (fadeSamples >= 32 && endIdx - fadeSamples > startIdx) {
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const data = decoded.getChannelData(ch);
      for (let i = 0; i < fadeSamples; i++) {
        const alpha = i / fadeSamples; // 0 -> 1 approaching endIdx
        const tailPos = endIdx - fadeSamples + i;
        const headTarget = data[startIdx];
        // Gently pull the final 20ms toward the exact sample value at loopStart (C0 seam continuity)
        const smooth = alpha * alpha * (3 - 2 * alpha);
        data[tailPos] = data[tailPos] * (1 - smooth * 0.85) + headTarget * (smooth * 0.85);
      }
    }
  }

  const cleanName = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;

  return {
    buffer: decoded,
    loopStart,
    loopEnd,
    name: cleanName
  };
}
