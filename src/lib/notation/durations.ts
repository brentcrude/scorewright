export type NoteType = 'whole' | 'half' | 'quarter' | 'eighth' | '16th';

export interface NoteValue {
  beats: number;
  type: NoteType;
  dots: number;
}

/** Legal single note values, longest first, in quarter-note beats. */
export const NOTE_VALUES: NoteValue[] = [
  { beats: 4, type: 'whole', dots: 0 },
  { beats: 3, type: 'half', dots: 1 },
  { beats: 2, type: 'half', dots: 0 },
  { beats: 1.5, type: 'quarter', dots: 1 },
  { beats: 1, type: 'quarter', dots: 0 },
  { beats: 0.75, type: 'eighth', dots: 1 },
  { beats: 0.5, type: 'eighth', dots: 0 },
  { beats: 0.25, type: '16th', dots: 0 },
];

const EPS = 1e-6;

export function valueFor(beats: number): NoteValue | null {
  return NOTE_VALUES.find((value) => Math.abs(value.beats - beats) < EPS) ?? null;
}

function frac(x: number): number {
  return x - Math.floor(x + EPS);
}

/**
 * Split a duration into note values an engraver would accept: never one value
 * that crosses a barline, and segments land on beats whenever possible. The
 * caller turns each segment into a tied note.
 */
export function splitDuration(start: number, duration: number, barLength: number): number[] {
  const segments: number[] = [];
  let position = start;
  let remaining = duration;
  let guard = 0;

  while (remaining > EPS && guard < 128) {
    guard += 1;
    const barEnd = (Math.floor(position / barLength + EPS) + 1) * barLength;
    const room = Math.max(EPS, barEnd - position);
    const limit = Math.min(remaining, room);
    const chosen = chooseValue(frac(position) < EPS, limit);
    segments.push(chosen);
    position += chosen;
    remaining -= chosen;
  }

  if (segments.length === 0) segments.push(Math.max(EPS, duration));
  return segments;
}

function chooseValue(onBeat: boolean, limit: number): number {
  const exact = NOTE_VALUES.find((value) => Math.abs(value.beats - limit) < EPS);
  if (exact) return exact.beats;

  for (const value of NOTE_VALUES) {
    if (value.beats > limit + EPS) continue;
    const endsOnBeat = frac(value.beats) < EPS;
    if (onBeat && endsOnBeat) return value.beats;
    if (!onBeat && value.beats <= 1 + EPS) return value.beats;
  }

  const fallback = NOTE_VALUES.find((value) => value.beats <= limit + EPS);
  return fallback ? fallback.beats : limit;
}
