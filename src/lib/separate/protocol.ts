export type SeparatedStemKind = 'vocals' | 'bass' | 'keys';

export interface SeparateRequest {
  type: 'separate';
  id: number;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface SeparatedStem {
  kind: SeparatedStemKind;
  samples: Float32Array;
}

export type SeparateResponse =
  | { type: 'progress'; id: number; value: number; stage: string }
  | { type: 'stems'; id: number; duration: number; stems: SeparatedStem[] }
  | { type: 'error'; id: number; message: string };
