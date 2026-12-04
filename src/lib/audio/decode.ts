export const TARGET_SAMPLE_RATE = 22050;

export interface DecodedAudio {
  samples: Float32Array;
  duration: number;
}

export interface DecodedStereo {
  left: Float32Array;
  right: Float32Array;
  duration: number;
}

async function loadBuffer(file: File): Promise<AudioBuffer> {
  const bytes = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, TARGET_SAMPLE_RATE);
  return ctx.decodeAudioData(bytes);
}

/**
 * Decode an audio file and hand back mono PCM at 22.05 kHz, the only input
 * Basic Pitch accepts. The browser does the codec work, the resampling and the
 * channel downmix — we never touch an FFT here.
 */
export async function decodeAudioFile(file: File): Promise<DecodedAudio> {
  const buffer = await loadBuffer(file);
  const mono =
    buffer.sampleRate === TARGET_SAMPLE_RATE ? downmix(buffer) : await resampleMono(buffer, TARGET_SAMPLE_RATE);
  normalise(mono, 0.9);
  return { samples: mono, duration: buffer.duration };
}

/**
 * The same decode, but keeping both channels at 22.05 kHz for separation. A
 * mono file comes back with identical channels, which the split stage detects.
 */
export async function decodeStereoFile(file: File): Promise<DecodedStereo> {
  const buffer = await loadBuffer(file);

  let left: Float32Array;
  let right: Float32Array;
  if (buffer.sampleRate === TARGET_SAMPLE_RATE) {
    left = buffer.getChannelData(0).slice();
    right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice() : left.slice();
  } else {
    [left, right] = await resampleStereo(buffer, TARGET_SAMPLE_RATE);
  }

  const peak = Math.max(peakAbs(left), peakAbs(right));
  if (peak > 0.0001) {
    const gain = 0.9 / peak;
    if (gain > 1.01 || gain < 0.99) {
      for (let i = 0; i < left.length; i += 1) left[i] *= gain;
      for (let i = 0; i < right.length; i += 1) right[i] *= gain;
    }
  }

  return { left, right, duration: buffer.duration };
}

function downmix(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < channels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) out[i] += data[i] / channels;
  }
  return out;
}

function render(buffer: AudioBuffer, rate: number, channels: 1 | 2): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.ceil(buffer.duration * rate));
  const ctx = new OfflineAudioContext(channels, frames, rate);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  return ctx.startRendering();
}

async function resampleMono(buffer: AudioBuffer, rate: number): Promise<Float32Array> {
  const rendered = await render(buffer, rate, 1);
  return rendered.getChannelData(0).slice();
}

async function resampleStereo(buffer: AudioBuffer, rate: number): Promise<[Float32Array, Float32Array]> {
  const rendered = await render(buffer, rate, 2);
  return [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
}

function normalise(samples: Float32Array, target: number): void {
  const peak = peakAbs(samples);
  if (peak <= 0.0001) return;
  const gain = target / peak;
  if (gain > 1.01 || gain < 0.99) {
    for (let i = 0; i < samples.length; i += 1) samples[i] *= gain;
  }
}

function peakAbs(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i]);
    if (value > peak) peak = value;
  }
  return peak;
}
