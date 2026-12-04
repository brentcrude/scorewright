/**
 * Source separation without a neural network.
 *
 * A full mix is split with soft masks over one STFT:
 *  - harmonic / percussive separation (a 2-D median filter, HPSS) marks the
 *    sustained tonal energy a pitch tracker should hear and pushes transients
 *    towards the residual part;
 *  - stereo centre: bins where mid energy dominates side energy belong to the
 *    lead, which is mixed down the middle in nearly every production;
 *  - a low band below ~500 Hz carries the bass.
 *
 * The masks partition the mix, so vocals + bass + keys reconstructs the input
 * exactly. This is classic DSP, not Demucs: it is fast and predictable, and it
 * cannot pull apart two sources that share a register and a stereo position.
 *
 * The spectrogram is processed one block of frames at a time, with a margin of
 * frames either side for the time median, so a long mix costs the same working
 * memory as a short one.
 */

const FFT_SIZE = 2048;
const HOP = 1024;
// Frames per block. The spectrogram is built and consumed a block at a time, so
// its memory use is fixed rather than growing with the length of the mix.
const BLOCK_FRAMES = 1024;
const BINS = FFT_SIZE / 2 + 1;
const TIME_RADIUS = 3; // 7 frames, about 0.3 s
const FREQ_RADIUS = 5; // 11 bins, about 120 Hz
const BASS_LOW_HZ = 180;
const BASS_HIGH_HZ = 500;
const CENTER_FLOOR = 0.5;
const CENTER_CEIL = 0.95;
const POWER_EPS = 1e-10;
const MONO_SPREAD = 0.02;
/**
 * Splitting has to hold the stereo input and the three parts at once, so a mix
 * beyond this length is kept as a single part instead of risking the tab.
 */
export const MAX_SPLIT_SECONDS = 10 * 60;

export interface SeparationResult {
  vocals: Float32Array;
  bass: Float32Array;
  keys: Float32Array;
}

export interface SeparateOptions {
  /** Peak-normalise each part. Off lets tests check the energy partition. */
  normalise?: boolean;
  /** Frames per block. Tests shrink it to check block edges; default is fixed. */
  blockFrames?: number;
}

export type SeparationProgress = (value: number, stage: string) => void;

/**
 * How much the channels differ, as |L-R| / |L+R|. A centred or mono mix is
 * near zero, hard-panned content is near one.
 */
export function stereoSpread(left: Float32Array, right: Float32Array): number {
  const length = Math.min(left.length, right.length);
  const step = Math.max(1, Math.floor(length / 40000));
  let side = 0;
  let mid = 0;
  for (let i = 0; i < length; i += step) {
    side += Math.abs(left[i] - right[i]);
    mid += Math.abs(left[i] + right[i]);
  }
  return mid < 1e-9 ? 0 : side / mid;
}

export function isStereoMix(left: Float32Array, right: Float32Array): boolean {
  return stereoSpread(left, right) >= MONO_SPREAD;
}

class Fft {
  private readonly cosines: Float32Array;
  private readonly sines: Float32Array;
  private readonly reverse: Uint32Array;

  constructor(readonly size: number) {
    this.cosines = new Float32Array(size / 2);
    this.sines = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i += 1) {
      const angle = (2 * Math.PI * i) / size;
      this.cosines[i] = Math.cos(angle);
      this.sines[i] = Math.sin(angle);
    }

    const bits = Math.round(Math.log2(size));
    this.reverse = new Uint32Array(size);
    for (let i = 0; i < size; i += 1) {
      let reversed = 0;
      for (let bit = 0; bit < bits; bit += 1) reversed |= ((i >> bit) & 1) << (bits - 1 - bit);
      this.reverse[i] = reversed >>> 0;
    }
  }

  forward(re: Float32Array, im: Float32Array): void {
    this.run(re, im, false);
  }

  inverse(re: Float32Array, im: Float32Array): void {
    this.run(re, im, true);
  }

  private run(re: Float32Array, im: Float32Array, inverse: boolean): void {
    const size = this.size;

    for (let i = 0; i < size; i += 1) {
      const j = this.reverse[i];
      if (j > i) {
        const reTmp = re[i];
        re[i] = re[j];
        re[j] = reTmp;
        const imTmp = im[i];
        im[i] = im[j];
        im[j] = imTmp;
      }
    }

    for (let length = 2; length <= size; length <<= 1) {
      const step = length >> 1;
      const twiddle = size / length;
      for (let start = 0; start < size; start += length) {
        for (let j = 0; j < step; j += 1) {
          const k = j * twiddle;
          const wr = this.cosines[k];
          const wi = inverse ? this.sines[k] : -this.sines[k];
          const a = start + j;
          const b = a + step;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }

    if (inverse) {
      const scale = 1 / size;
      for (let i = 0; i < size; i += 1) {
        re[i] *= scale;
        im[i] *= scale;
      }
    }
  }
}

function hann(size: number): Float32Array {
  const window = new Float32Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return window;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function medianTime(mag: Float32Array, frames: number, bins: number, radius: number, out: Float32Array): void {
  const column = new Float32Array(frames);
  const scratch = new Float32Array(radius * 2 + 1);

  for (let bin = 0; bin < bins; bin += 1) {
    for (let frame = 0; frame < frames; frame += 1) column[frame] = mag[frame * bins + bin];
    for (let frame = 0; frame < frames; frame += 1) {
      const low = Math.max(0, frame - radius);
      const high = Math.min(frames - 1, frame + radius);
      let count = 0;
      for (let i = low; i <= high; i += 1) {
        const value = column[i];
        let j = count;
        while (j > 0 && scratch[j - 1] > value) {
          scratch[j] = scratch[j - 1];
          j -= 1;
        }
        scratch[j] = value;
        count += 1;
      }
      out[frame * bins + bin] = scratch[count >> 1];
    }
  }
}

function medianFrequency(mag: Float32Array, frames: number, bins: number, radius: number, out: Float32Array): void {
  const scratch = new Float32Array(radius * 2 + 1);

  for (let frame = 0; frame < frames; frame += 1) {
    const base = frame * bins;
    for (let bin = 0; bin < bins; bin += 1) {
      const low = Math.max(0, bin - radius);
      const high = Math.min(bins - 1, bin + radius);
      let count = 0;
      for (let i = low; i <= high; i += 1) {
        const value = mag[base + i];
        let j = count;
        while (j > 0 && scratch[j - 1] > value) {
          scratch[j] = scratch[j - 1];
          j -= 1;
        }
        scratch[j] = value;
        count += 1;
      }
      out[base + bin] = scratch[count >> 1];
    }
  }
}

function normalisePeak(samples: Float32Array): void {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i]);
    if (value > peak) peak = value;
  }
  if (peak < 1e-4) return;
  // Cap the boost so a near-silent part is not lifted into a wall of noise.
  const gain = Math.min(4, 0.9 / peak);
  if (gain < 0.99 || gain > 1.01) {
    for (let i = 0; i < samples.length; i += 1) samples[i] *= gain;
  }
}

export function separateMix(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  onProgress: SeparationProgress = () => undefined,
  options: SeparateOptions = {},
): SeparationResult {
  const length = Math.min(left.length, right.length);
  if (length === 0) {
    return { vocals: new Float32Array(0), bass: new Float32Array(0), keys: new Float32Array(0) };
  }

  const frames = Math.ceil(length / HOP) + 1;
  const fft = new Fft(FFT_SIZE);
  const window = hann(FFT_SIZE);
  const blockFrames = Math.max(TIME_RADIUS * 2 + 8, Math.min(options.blockFrames ?? BLOCK_FRAMES, frames));

  // Overlap-add buffers for the two masked parts and for the sum of squared
  // windows. Only the mono mid signal needs a synthesis pass — masking is
  // linear, so masking (L+R)/2 equals the average of masking L and R.
  const vocals = new Float32Array(length);
  const bass = new Float32Array(length);
  // Holds the window weight while frames are accumulated, then the residual.
  const keys = new Float32Array(length);

  const scratchRe = new Float32Array(FFT_SIZE);
  const scratchIm = new Float32Array(FFT_SIZE);
  const midRe = new Float32Array(FFT_SIZE);
  const midIm = new Float32Array(FFT_SIZE);
  const maskRe = new Float32Array(FFT_SIZE);
  const maskIm = new Float32Array(FFT_SIZE);
  const gainVocals = new Float32Array(BINS);
  const gainBass = new Float32Array(BINS);

  const half = FFT_SIZE >> 1;

  const addMasked = (
    srcRe: Float32Array,
    srcIm: Float32Array,
    base: number,
    gains: Float32Array,
    out: Float32Array,
    frame: number,
  ): void => {
    for (let bin = 0; bin < BINS; bin += 1) {
      const gain = gains[bin];
      maskRe[bin] = srcRe[base + bin] * gain;
      maskIm[bin] = srcIm[base + bin] * gain;
    }
    // Rebuild the negative frequencies so the inverse transform is real.
    for (let bin = 1; bin < half; bin += 1) {
      maskRe[FFT_SIZE - bin] = maskRe[bin];
      maskIm[FFT_SIZE - bin] = -maskIm[bin];
    }
    maskIm[0] = 0;
    maskIm[half] = 0;
    fft.inverse(maskRe, maskIm);

    const start = frame * HOP;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      const sample = start + i;
      if (sample < length) out[sample] += maskRe[i] * window[i];
    }
  };

  let reported = 0.03;
  const report = (value: number, stage: string): void => {
    if (value - reported < 0.005) return;
    reported = value;
    onProgress(value, stage);
  };
  onProgress(0.03, 'analysing the mix');

  for (let blockStart = 0; blockStart < frames; blockStart += blockFrames) {
    const blockEnd = Math.min(frames, blockStart + blockFrames);
    // The time median reads TIME_RADIUS frames either side, so each block keeps
    // that much context and only writes out its own frames. Working memory is
    // therefore set by blockFrames, not by the length of the mix.
    const localStart = Math.max(0, blockStart - TIME_RADIUS);
    const localEnd = Math.min(frames, blockEnd + TIME_RADIUS);
    const localFrames = localEnd - localStart;
    const plane = localFrames * BINS;

    const reL = new Float32Array(plane);
    const imL = new Float32Array(plane);
    const reR = new Float32Array(plane);
    const imR = new Float32Array(plane);
    const mag = new Float32Array(plane);

    for (let frame = localStart; frame < localEnd; frame += 1) {
      const start = frame * HOP;
      const base = (frame - localStart) * BINS;

      scratchRe.fill(0);
      scratchIm.fill(0);
      for (let i = 0; i < FFT_SIZE; i += 1) {
        const sample = start + i;
        if (sample < length) scratchRe[i] = left[sample] * window[i];
      }
      fft.forward(scratchRe, scratchIm);
      for (let bin = 0; bin < BINS; bin += 1) {
        const re = scratchRe[bin];
        const im = scratchIm[bin];
        reL[base + bin] = re;
        imL[base + bin] = im;
        mag[base + bin] = Math.hypot(re, im);
      }

      scratchRe.fill(0);
      scratchIm.fill(0);
      for (let i = 0; i < FFT_SIZE; i += 1) {
        const sample = start + i;
        if (sample < length) scratchRe[i] = right[sample] * window[i];
      }
      fft.forward(scratchRe, scratchIm);
      for (let bin = 0; bin < BINS; bin += 1) {
        const re = scratchRe[bin];
        const im = scratchIm[bin];
        reR[base + bin] = re;
        imR[base + bin] = im;
        mag[base + bin] += Math.hypot(re, im);
      }

      report(0.03 + 0.4 * ((frame + 1) / frames), 'analysing the mix');
    }

    report(0.46, 'separating tonal content');
    const harmonic = new Float32Array(plane);
    medianTime(mag, localFrames, BINS, TIME_RADIUS, harmonic);

    report(0.56, 'separating transients');
    const percussive = new Float32Array(plane);
    medianFrequency(mag, localFrames, BINS, FREQ_RADIUS, percussive);

    for (let frame = blockStart; frame < blockEnd; frame += 1) {
      const base = (frame - localStart) * BINS;

      for (let bin = 0; bin < BINS; bin += 1) {
        const h = harmonic[base + bin];
        const p = percussive[base + bin];
        const tonal = (h * h) / (h * h + p * p + POWER_EPS);

        const frequency = (bin * sampleRate) / FFT_SIZE;
        const low = 1 - smoothstep(BASS_LOW_HZ, BASS_HIGH_HZ, frequency);

        const lRe = reL[base + bin];
        const lIm = imL[base + bin];
        const rRe = reR[base + bin];
        const rIm = imR[base + bin];
        const mRe = (lRe + rRe) * 0.5;
        const mIm = (lIm + rIm) * 0.5;
        const sRe = (lRe - rRe) * 0.5;
        const sIm = (lIm - rIm) * 0.5;
        const mPow = mRe * mRe + mIm * mIm;
        const sPow = sRe * sRe + sIm * sIm;
        const ratio = mPow / (mPow + sPow + POWER_EPS);
        const center = Math.min(1, Math.max(0, (ratio - CENTER_FLOOR) / (CENTER_CEIL - CENTER_FLOOR)));

        const bassGain = low * (0.35 + 0.65 * tonal);
        const vocalGain = Math.min((1 - low) * center * (0.25 + 0.75 * tonal), 1 - bassGain);
        gainBass[bin] = bassGain;
        gainVocals[bin] = vocalGain;
        // Synthesise straight from the mid spectrum: the same masks applied to
        // L and R and averaged give exactly this.
        midRe[bin] = mRe;
        midIm[bin] = mIm;
      }

      addMasked(midRe, midIm, 0, gainVocals, vocals, frame);
      addMasked(midRe, midIm, 0, gainBass, bass, frame);

      const start = frame * HOP;
      for (let i = 0; i < FFT_SIZE; i += 1) {
        const sample = start + i;
        if (sample < length) keys[sample] += window[i] * window[i];
      }
    }

    report(0.6 + 0.35 * (blockEnd / frames), 'splitting into parts');
  }

  // Undo the overlap-add weight, then the residual part fills the same buffer.
  for (let i = 0; i < length; i += 1) {
    const weight = keys[i] > 1e-8 ? 1 / keys[i] : 0;
    const vocal = vocals[i] * weight;
    const low = bass[i] * weight;
    vocals[i] = vocal;
    bass[i] = low;
    keys[i] = (left[i] + right[i]) * 0.5 - vocal - low;
  }

  if (options.normalise !== false) {
    normalisePeak(vocals);
    normalisePeak(bass);
    normalisePeak(keys);
  }

  onProgress(1, 'stems ready');
  return { vocals, bass, keys };
}
