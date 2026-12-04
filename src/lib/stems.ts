import type { StemEdits } from './edits';
import type { PartKind, RawNote } from './types';

export type StemStatus = 'idle' | 'decoding' | 'separating' | 'running' | 'done' | 'error';

export interface Stem {
  key: number;
  file: File;
  name: string;
  /** Song name, when this stem was produced by splitting a mix. */
  group?: string;
  kind: PartKind;
  active: boolean;
  status: StemStatus;
  /** Current notes: the model output with the user's edits replayed over it. */
  notes: RawNote[];
  /** Last unedited model output, so edits can be re-applied after a re-run. */
  modelNotes: RawNote[];
  edits: StemEdits;
  duration: number;
  /** Decoded mono audio, present for split stems until they are transcribed. */
  samples?: Float32Array;
  hint?: string;
  error?: string;
}

export const KIND_ORDER: PartKind[] = ['vocals', 'melody', 'bass', 'keys', 'other'];

export function guessKind(fileName: string, index: number, total: number): PartKind {
  const name = fileName.toLowerCase();
  if (/vocal|vox|voice|sing|lead/.test(name)) return 'vocals';
  if (/bass/.test(name)) return 'bass';
  if (/piano|keys|keyboard|rhodes|organ/.test(name)) return 'keys';
  if (/guitar|strings|brass|inst|melody/.test(name)) return 'other';
  if (total === 1) return 'other';
  return ('vocals,bass,keys,other'.split(',') as PartKind[])[index % 4];
}

const STEM_WORDS = /vocal|vox|voice|sing|lead|bass|piano|keys|keyboard|rhodes|organ|guitar|string|brass|drum|perc|inst|melody|stem|acap|backing/i;

/** A file with no instrument in its name is treated as a full mix worth splitting. */
export function looksLikeFullMix(fileName: string): boolean {
  return !STEM_WORDS.test(fileName);
}

export function prettyName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  const spaced = base.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function isAudioFile(file: File): boolean {
  return (
    file.type.startsWith('audio/') ||
    /\.(mp3|wav|wave|flac|ogg|oga|m4a|aac|aiff?|webm)$/i.test(file.name)
  );
}
