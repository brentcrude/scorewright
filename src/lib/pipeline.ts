import { buildPart, emptyMeasure } from './notation/build';
import { detectKey } from './notation/key';
import { estimateTempo } from './rhythm/tempo';
import { mergeRepeats, quantizeNotes } from './rhythm/quantize';
import { PART_KINDS } from './types';
import type { PartKind, QuantizedNote, RawPart, Score, ScorePart, ScoreSettings } from './types';

export interface DisplayNote {
  partId: string;
  kind: PartKind;
  color: string;
  note: QuantizedNote;
}

export interface BuiltScore {
  score: Score;
  display: DisplayNote[];
  totalBeats: number;
}

export function buildScore(parts: RawPart[], settings: ScoreSettings, title: string): BuiltScore {
  const display: DisplayNote[] = [];
  const scoreParts: ScorePart[] = [];
  let maxMeasures = 1;

  for (const [index, part] of parts.entries()) {
    const quantized = quantizeNotes(part.notes, {
      bpm: settings.bpm,
      grid: settings.grid,
      phaseSeconds: settings.phaseSeconds,
      minVelocity: settings.minVelocity,
    });

    const info = PART_KINDS[part.kind];
    for (const note of quantized) {
      display.push({ partId: part.id, kind: part.kind, color: info.color, note });
    }

    const built = buildPart({
      id: `P${index + 1}`,
      name: part.name,
      kind: part.kind,
      notes: quantized,
      beatsPerBar: settings.beatsPerBar,
      splitPitch: settings.splitPitch,
      forceGrandStaff: settings.forceGrandStaff,
    });

    maxMeasures = Math.max(maxMeasures, built.measures.length);
    scoreParts.push(built);
  }

  // Every part needs the same number of measures, or importers misalign staves.
  for (const part of scoreParts) {
    while (part.measures.length < maxMeasures) {
      part.measures.push(emptyMeasure(part.measures.length, settings.beatsPerBar));
    }
  }

  const totalBeats = Math.max(1, maxMeasures * settings.beatsPerBar);

  return {
    score: {
      title,
      bpm: settings.bpm,
      beatsPerBar: settings.beatsPerBar,
      beatUnit: settings.beatUnit,
      keyFifths: settings.keyFifths,
      keyMode: settings.keyMode,
      parts: scoreParts,
    },
    display,
    totalBeats,
  };
}

export interface DetectedDefaults {
  bpm: number;
  phase: number;
  tempoConfidence: number;
  fifths: number;
  mode: 'major' | 'minor';
  keyConfidence: number;
}

export function detectDefaults(parts: RawPart[], beatsPerBar: number): DetectedDefaults {
  // Detection has to see the same notes the score will: split detections of one
  // held note otherwise read as extra attacks and pull the tempo off-grid.
  const notes = mergeRepeats(parts.flatMap((part) => part.notes));
  const duration = parts.reduce((max, part) => Math.max(max, part.durationSeconds), 1);
  const tempo = estimateTempo(notes, duration, beatsPerBar);
  const key = detectKey(notes);
  return {
    bpm: tempo.bpm,
    phase: tempo.phase,
    tempoConfidence: tempo.confidence,
    fifths: key.fifths,
    mode: key.mode,
    keyConfidence: key.confidence,
  };
}
