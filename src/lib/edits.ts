import type { RawNote } from './types';

/**
 * Piano-roll edits are kept apart from the model output. Every re-run of note
 * extraction (sensitivity, or a re-transcription) is treated as a fresh
 * proposal; the edits are replayed over it by detection identity, so they
 * survive instead of being overwritten.
 */
export interface StemEdits {
  /** Keys of model detections the user deleted. */
  removed: string[];
  /** Model detection key -> where the user dragged it. */
  moved: Record<string, { start: number; pitch: number }>;
}

export function newEdits(): StemEdits {
  return { removed: [], moved: {} };
}

/** A detection's identity: pitch and onset are stable across threshold tweaks. */
export function noteKey(note: Pick<RawNote, 'pitch' | 'start'>): string {
  return `${note.pitch}@${note.start.toFixed(3)}`;
}

export function applyEdits(notes: RawNote[], edits: StemEdits): RawNote[] {
  const removed = new Set(edits.removed);
  const result: RawNote[] = [];

  for (const note of notes) {
    const key = note.sourceKey ?? noteKey(note);
    if (removed.has(key)) continue;

    const moved = edits.moved[key];
    result.push({
      ...note,
      sourceKey: key,
      start: moved ? moved.start : note.start,
      pitch: moved ? moved.pitch : note.pitch,
    });
  }

  return result.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
