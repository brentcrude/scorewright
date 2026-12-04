import type { QuantizedNote, RawNote } from '../types';

export interface QuantizeOptions {
  bpm: number;
  /** Subdivisions of a quarter-note beat: 2 = eighths, 4 = sixteenths. */
  grid: 2 | 4;
  phaseSeconds: number;
  minVelocity: number;
}

const EPS = 1e-6;

function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/**
 * Put detected note times on a metrical grid. Without this, model timings
 * produce a cloud of irrational tuplets; with it, everything is expressible as
 * note values and ties.
 */
export function quantizeNotes(notes: RawNote[], options: QuantizeOptions): QuantizedNote[] {
  const secondsPerBeat = 60 / options.bpm;
  const step = 1 / options.grid;
  const quantized: QuantizedNote[] = [];

  for (const note of mergeRepeats(notes)) {
    if (note.velocity < options.minVelocity) continue;

    const rawBeat = (note.start - options.phaseSeconds) / secondsPerBeat;
    const start = Math.max(0, Math.round(rawBeat / step) * step);
    const rawDuration = note.duration / secondsPerBeat;
    const duration = Math.max(step, Math.round(rawDuration / step) * step);

    quantized.push({
      id: note.id,
      start: roundTo(start, 4),
      duration: roundTo(duration, 4),
      pitch: Math.round(note.pitch),
      velocity: note.velocity,
    });
  }

  quantized.sort((a, b) => a.start - b.start || a.pitch - b.pitch);

  // Collapse duplicates the grid created (same pitch, same slot).
  const deduped: QuantizedNote[] = [];
  for (const note of quantized) {
    const previous = deduped[deduped.length - 1];
    if (previous && previous.pitch === note.pitch && Math.abs(previous.start - note.start) < EPS) {
      previous.duration = Math.max(previous.duration, note.duration);
      previous.velocity = Math.max(previous.velocity, note.velocity);
      continue;
    }
    deduped.push(note);
  }

  // A pitch cannot overlap itself: trim the earlier note to the next attack.
  for (let i = 0; i < deduped.length - 1; i += 1) {
    const current = deduped[i];
    for (let j = i + 1; j < deduped.length; j += 1) {
      const next = deduped[j];
      if (next.pitch !== current.pitch) continue;
      if (next.start < current.start + current.duration - EPS) {
        const trimmed = roundTo(next.start - current.start, 4);
        current.duration = trimmed >= step ? trimmed : step;
      }
      break;
    }
  }

  return deduped;
}

/**
 * Basic Pitch often reports one held note as two detections a few milliseconds
 * apart. Join those back together before quantising, or the score gains a
 * spurious re-articulation on every long note.
 */
export function mergeRepeats(notes: RawNote[]): RawNote[] {
  const byPitch = new Map<number, RawNote[]>();
  for (const note of notes) {
    const list = byPitch.get(note.pitch) ?? [];
    list.push({ ...note });
    byPitch.set(note.pitch, list);
  }

  const merged: RawNote[] = [];
  for (const list of byPitch.values()) {
    list.sort((a, b) => a.start - b.start);
    let current = list[0];
    for (let index = 1; index < list.length; index += 1) {
      const next = list[index];
      const gap = next.start - (current.start + current.duration);
      if (gap >= -0.01 && gap <= 0.05 && next.start > current.start) {
        current.duration = Math.max(current.duration, next.start + next.duration - current.start);
        current.velocity = Math.max(current.velocity, next.velocity);
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
  }

  return merged.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

export function beatsToSeconds(beats: number, bpm: number, phaseSeconds: number): number {
  return beats * (60 / bpm) + phaseSeconds;
}

export function secondsToBeats(seconds: number, bpm: number, phaseSeconds: number): number {
  return (seconds - phaseSeconds) / (60 / bpm);
}
