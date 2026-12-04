import type { Clef, PartKind } from '../types';

export type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export interface KeyGuess {
  fifths: number;
  mode: 'major' | 'minor';
  confidence: number;
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_FIFTHS: Record<number, number> = {
  0: 0, 1: -5, 2: 2, 3: -3, 4: 4, 5: -1, 6: 6, 7: 1, 8: -4, 9: 3, 10: -2, 11: 5,
};

const MINOR_FIFTHS: Record<number, number> = {
  9: 0, 4: 1, 11: 2, 6: 3, 1: 4, 8: 5, 3: -6, 10: -5, 2: -1, 7: -2, 0: -3, 5: -4,
};

const LETTERS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];

/**
 * Krumhansl–Schmuckler key finding over a duration-weighted pitch-class
 * histogram. Good enough to pick the right key signature for a transcription;
 * the user can always override it.
 */
export function detectKey(notes: { pitch: number; duration: number }[]): KeyGuess {
  const hist = new Array<number>(12).fill(0);
  for (const note of notes) {
    hist[((note.pitch % 12) + 12) % 12] += Math.sqrt(Math.max(0.01, note.duration));
  }

  let best: KeyGuess = { fifths: 0, mode: 'major', confidence: 0 };
  let bestScore = -Infinity;
  let second = -Infinity;

  for (const mode of ['major', 'minor'] as const) {
    const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
    for (let tonic = 0; tonic < 12; tonic += 1) {
      const rotated = profile.map((_, i) => profile[(i - tonic + 12) % 12]);
      const score = pearson(rotated, hist);
      if (score > bestScore) {
        second = bestScore;
        bestScore = score;
        best = {
          fifths: (mode === 'major' ? MAJOR_FIFTHS : MINOR_FIFTHS)[tonic] ?? 0,
          mode,
          confidence: score,
        };
      } else if (score > second) {
        second = score;
      }
    }
  }

  const margin = Number.isFinite(second) ? Math.max(0, bestScore - second) : 0;
  return { ...best, confidence: Math.max(0, Math.min(1, best.confidence * 0.7 + margin * 2)) };
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da === 0 || db === 0) return 0;
  return num / Math.sqrt(da * db);
}

export function keyName(fifths: number, mode: 'major' | 'minor'): string {
  const majorNames: Record<number, string> = {
    [-7]: 'Cb', [-6]: 'Gb', [-5]: 'Db', [-4]: 'Ab', [-3]: 'Eb', [-2]: 'Bb', [-1]: 'F',
    0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#',
  };
  const minorNames: Record<number, string> = {
    [-7]: 'Ab', [-6]: 'Eb', [-5]: 'Bb', [-4]: 'F', [-3]: 'C', [-2]: 'G', [-1]: 'D',
    0: 'A', 1: 'E', 2: 'B', 3: 'F#', 4: 'C#', 5: 'G#', 6: 'D#', 7: 'A#',
  };
  const name = (mode === 'major' ? majorNames : minorNames)[fifths] ?? 'C';
  return `${name} ${mode}`;
}

export interface Spelling {
  step: Step;
  alter: number;
  octave: number;
}

/**
 * Spell a MIDI pitch inside a key. Diatonic pitches use the key's own letters;
 * chromatic pitches pick the spelling with the fewest accidentals, biased by
 * melodic direction (sharps rising, flats falling) the way an engraver would.
 */
export function spellPitch(pitch: number, fifths: number, mode: 'major' | 'minor', previous?: number): Spelling {
  const pc = ((pitch % 12) + 12) % 12;
  const diatonic = diatonicMap(fifths, mode);
  const direct = diatonic.get(pc);
  if (direct) return withOctave(pc, direct.step, direct.alter, pitch);

  const direction = previous === undefined ? 0 : Math.sign(pitch - previous);
  let best: { step: Step; alter: number; score: number } | null = null;

  for (let letterIndex = 0; letterIndex < 7; letterIndex += 1) {
    const natural = NATURAL_PC[letterIndex];
    let alter = ((pc - natural + 6) % 12) - 6;
    while (alter > 2) alter -= 12;
    while (alter < -2) alter += 12;
    let score = Math.abs(alter) * 3;
    if (alter > 0 && direction < 0) score += 1.5;
    if (alter < 0 && direction > 0) score += 1.5;
    if (fifths < 0 && alter > 0) score += 0.5;
    if (fifths > 0 && alter < 0) score += 0.5;
    if (!best || score < best.score) best = { step: LETTERS[letterIndex], alter, score };
  }

  const chosen = best ?? { step: 'C' as Step, alter: 0, score: 0 };
  return withOctave(pc, chosen.step, chosen.alter, pitch);
}

function withOctave(pc: number, step: Step, alter: number, pitch: number): Spelling {
  const natural = NATURAL_PC[LETTERS.indexOf(step)];
  const octave = Math.floor((pitch - natural - alter) / 12) - 1;
  void pc;
  return { step, alter, octave };
}

function diatonicMap(fifths: number, mode: 'major' | 'minor'): Map<number, { step: Step; alter: number }> {
  const map = new Map<number, { step: Step; alter: number }>();
  const tonicPc = (((fifths * 7 + (mode === 'minor' ? 9 : 0)) % 12) + 12) % 12;
  const tonicLetter = (((fifths * 4 + (mode === 'minor' ? 5 : 0)) % 7) + 7) % 7;
  const degrees = [0, 2, 4, 5, 7, 9, 11];

  for (let degree = 0; degree < 7; degree += 1) {
    const letterIndex = (tonicLetter + degree) % 7;
    const natural = NATURAL_PC[letterIndex];
    const target = (tonicPc + degrees[degree]) % 12;
    let alter = ((target - natural + 6) % 12) - 6;
    if (alter === -6) alter = 6;
    map.set(target, { step: LETTERS[letterIndex], alter });
  }
  return map;
}

export function defaultClef(kind: PartKind): Clef {
  if (kind === 'bass') return 'bass';
  if (kind === 'keys' || kind === 'other') return 'grand';
  return 'treble';
}
