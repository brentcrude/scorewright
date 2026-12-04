export type PartKind = 'vocals' | 'melody' | 'bass' | 'keys' | 'other';

export interface PartKindInfo {
  kind: PartKind;
  label: string;
  short: string;
  color: string;
  program: number; // General MIDI program, 0-based
  range: [number, number]; // MIDI pitch bounds used as defaults
  polyphonic: boolean;
}

export const PART_KINDS: Record<PartKind, PartKindInfo> = {
  vocals: {
    kind: 'vocals',
    label: 'Lead / vocal',
    short: 'Vox',
    color: '#ff8f6b',
    program: 52,
    range: [48, 84],
    polyphonic: false,
  },
  melody: {
    kind: 'melody',
    label: 'Melody',
    short: 'Mel',
    color: '#ffd166',
    program: 73,
    range: [48, 88],
    polyphonic: false,
  },
  bass: {
    kind: 'bass',
    label: 'Bass',
    short: 'Bass',
    color: '#4dabf7',
    program: 33,
    range: [28, 60],
    polyphonic: false,
  },
  keys: {
    kind: 'keys',
    label: 'Keys / piano',
    short: 'Keys',
    color: '#69db7c',
    program: 0,
    range: [36, 96],
    polyphonic: true,
  },
  other: {
    kind: 'other',
    label: 'Other / full mix',
    short: 'Mix',
    color: '#b197fc',
    program: 0,
    range: [31, 96],
    polyphonic: true,
  },
};

/** A note as detected by the model, in seconds. */
export interface RawNote {
  id: number;
  start: number;
  duration: number;
  pitch: number;
  velocity: number; // 0..1
  /** Identity of the model detection behind an edited copy. */
  sourceKey?: string;
}

export interface RawPart {
  id: string;
  name: string;
  kind: PartKind;
  sourceName: string;
  notes: RawNote[];
  durationSeconds: number;
}

export interface NoteSettings {
  onsetThreshold: number;
  frameThreshold: number;
  minNoteLengthMs: number;
  minPitch: number;
  maxPitch: number;
}

export interface ScoreSettings {
  bpm: number;
  beatsPerBar: number;
  beatUnit: number;
  grid: 2 | 4;
  phaseSeconds: number;
  keyFifths: number;
  keyMode: 'major' | 'minor';
  splitPitch: number;
  minVelocity: number;
  /** Force grand staff for polyphonic parts even when the range fits one staff. */
  forceGrandStaff: boolean;
}

export type Clef = 'treble' | 'bass' | 'grand';

/** A note expressed in beats, already snapped to the grid. */
export interface QuantizedNote {
  id: number;
  start: number;
  duration: number;
  pitch: number;
  velocity: number;
}

export interface NotatedNote {
  id: number;
  start: number; // absolute beats from the start of the piece
  duration: number;
  pitch: number;
  voice: number;
  staff: number;
  tieStart: boolean;
  tieStop: boolean;
}

export interface NotatedRest {
  start: number;
  duration: number;
  voice: number;
  staff: number;
}

export interface MeasureVoice {
  voice: number;
  staff: number;
  notes: NotatedNote[];
  rests: NotatedRest[];
}

export interface Measure {
  index: number;
  voices: MeasureVoice[];
}

export interface ScorePart {
  id: string;
  name: string;
  kind: PartKind;
  clef: Clef;
  staves: 1 | 2;
  measures: Measure[];
  voices: { voice: number; staff: number }[];
  noteCount: number;
}

export interface Score {
  title: string;
  bpm: number;
  beatsPerBar: number;
  beatUnit: number;
  keyFifths: number;
  keyMode: 'major' | 'minor';
  parts: ScorePart[];
}
