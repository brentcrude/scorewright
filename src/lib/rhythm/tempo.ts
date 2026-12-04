import type { RawNote } from '../types';

export interface TempoEstimate {
  bpm: number;
  /** Seconds from the start of the audio to the first beat of a bar. */
  phase: number;
  confidence: number;
}

const MIN_BPM = 45;
const MAX_BPM = 200;
const PHASE_STEPS = 24;
const SIGMA = 0.055;
const MAX_ONSETS = 600;

/**
 * Tempo and downbeat from note onsets only. Every plausible tempo is scored by
 * how tightly the onsets sit on its beat grid, weighted by a prior around
 * 110 BPM. Sweeping outright avoids the classic octave errors that come from
 * reading the autocorrelation peak directly.
 */
export function estimateTempo(notes: RawNote[], durationSeconds: number, beatsPerBar: number): TempoEstimate {
  if (notes.length < 6 || durationSeconds < 2) {
    return { bpm: 120, phase: 0, confidence: 0 };
  }

  const onsets = sampleOnsets(notes, MAX_ONSETS);
  const scores: { bpm: number; score: number }[] = [];
  let best = { bpm: 120, phase: 0, score: -Infinity };

  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 1) {
    const aligned = alignment(onsets, bpm, beatsPerBar, PHASE_STEPS);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.55, 2));
    const score = aligned.score * Math.pow(prior, 0.4);
    scores.push({ bpm, score });

    if (score > best.score) {
      best = { bpm, phase: aligned.phase, score };
    }
  }

  // Refine the downbeat with a finer phase sweep at the winning tempo.
  const refined = alignment(onsets, best.bpm, beatsPerBar, 96);
  const rival = scores
    .filter((entry) => Math.abs(entry.bpm - best.bpm) / best.bpm > 0.06)
    .reduce((max, entry) => Math.max(max, entry.score), 0);
  const confidence = best.score > 0 ? Math.max(0, Math.min(1, (best.score - rival) / best.score)) : 0;

  return { bpm: best.bpm, phase: refined.phase, confidence };
}

function alignment(
  onsets: number[],
  bpm: number,
  beatsPerBar: number,
  steps: number,
): { score: number; phase: number } {
  const period = 60 / bpm;
  let bestScore = -1;
  let bestPhase = 0;

  for (let step = 0; step < steps; step += 1) {
    const phase = (step / steps) * period;
    let total = 0;

    for (const onset of onsets) {
      const beats = (onset - phase) / period;
      const nearest = Math.round(beats);
      const distance = Math.abs(beats - nearest) * period;
      const weight = ((nearest % beatsPerBar) + beatsPerBar) % beatsPerBar === 0 ? 1.1 : 1;
      total += Math.exp(-0.5 * Math.pow(distance / SIGMA, 2)) * weight;
    }

    const score = total / onsets.length;
    if (score > bestScore) {
      bestScore = score;
      bestPhase = phase;
    }
  }

  return { score: bestScore, phase: bestPhase };
}

function sampleOnsets(notes: RawNote[], limit: number): number[] {
  const sorted = notes.map((note) => note.start).sort((a, b) => a - b);
  if (sorted.length <= limit) return sorted;

  const stride = Math.ceil(sorted.length / limit);
  const sampled: number[] = [];
  for (let index = 0; index < sorted.length; index += stride) sampled.push(sorted[index]);
  return sampled;
}
