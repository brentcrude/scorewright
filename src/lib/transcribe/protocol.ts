import type { NoteSettings, RawNote } from '../types';

export interface TranscribeRequest {
  type: 'transcribe';
  id: number;
  samples: Float32Array;
  settings: NoteSettings;
}

/** Re-run only the note extraction step against cached frame/onset output. */
export interface ThresholdRequest {
  type: 'thresholds';
  id: number;
  settings: NoteSettings;
}

export interface CancelRequest {
  type: 'cancel';
  id: number;
}

export type WorkerRequest = TranscribeRequest | ThresholdRequest | CancelRequest;

export type WorkerResponse =
  | { type: 'progress'; id: number; value: number; stage: string }
  | { type: 'notes'; id: number; notes: RawNote[] }
  | { type: 'error'; id: number; message: string };
