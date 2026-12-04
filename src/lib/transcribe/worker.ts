import * as tf from '@tensorflow/tfjs';
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import type { NoteSettings, RawNote } from '../types';
import type { WorkerRequest, WorkerResponse } from './protocol';

declare const self: {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

const MODEL_URL = `${import.meta.env.BASE_URL}model/model.json`;
const FPS = 22050 / 256; // annotation frames per second, 86.13
const MAX_CACHED = 4;

interface Analysis {
  frames: number[][];
  onsets: number[][];
  settings: NoteSettings;
}

const analyses = new Map<number, Analysis>();
let modelPromise: Promise<BasicPitch> | null = null;
let cancelled = new Set<number>();

async function getModel(): Promise<BasicPitch> {
  if (!modelPromise) {
    modelPromise = (async () => {
      // The CPU backend is the only one that behaves identically in every
      // worker; WebGL in a worker needs OffscreenCanvas and fails opaquely.
      await tf.setBackend('cpu');
      await tf.ready();
      return new BasicPitch(MODEL_URL);
    })();
  }
  return modelPromise;
}

function midiToHz(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function extractNotes(frames: number[][], onsets: number[][], settings: NoteSettings): RawNote[] {
  // outputToNotesPoly zeroes out bins outside the requested pitch range, so it
  // must never see the cached arrays directly.
  const frameCopy = frames.map((row) => row.slice());
  const onsetCopy = onsets.map((row) => row.slice());
  const minFrames = Math.max(1, Math.round((settings.minNoteLengthMs / 1000) * FPS));

  const events = outputToNotesPoly(
    frameCopy,
    onsetCopy,
    settings.onsetThreshold,
    settings.frameThreshold,
    minFrames,
    true,
    midiToHz(settings.maxPitch),
    midiToHz(settings.minPitch),
    true,
    11,
  );

  const timed = noteFramesToTime(events);
  const notes: RawNote[] = timed
    .filter(
      (note) =>
        note.pitchMidi >= settings.minPitch &&
        note.pitchMidi <= settings.maxPitch &&
        note.durationSeconds > 0.02,
    )
    .map((note, index) => ({
      id: index,
      start: Math.max(0, note.startTimeSeconds),
      duration: note.durationSeconds,
      pitch: Math.round(note.pitchMidi),
      velocity: clamp01(note.amplitude),
    }));

  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  notes.forEach((note, index) => {
    note.id = index;
  });
  return notes;
}

function remember(id: number, analysis: Analysis): void {
  analyses.set(id, analysis);
  while (analyses.size > MAX_CACHED) {
    const oldest = analyses.keys().next().value;
    if (oldest === undefined) break;
    analyses.delete(oldest);
  }
}

async function transcribe(request: Extract<WorkerRequest, { type: 'transcribe' }>): Promise<void> {
  const { id, samples, settings } = request;

  self.postMessage({ type: 'progress', id, value: 0, stage: 'loading model' });
  const basicPitch = await getModel();
  if (cancelled.has(id)) return;

  const frames: number[][] = [];
  const onsets: number[][] = [];
  let lastPercent = -1;

  await basicPitch.evaluateModel(
    samples,
    (frameBatch, onsetBatch) => {
      frames.push(...frameBatch);
      onsets.push(...onsetBatch);
    },
    (value) => {
      if (cancelled.has(id)) throw new Error('cancelled');
      const percent = Math.floor(value * 100);
      if (percent !== lastPercent) {
        lastPercent = percent;
        self.postMessage({ type: 'progress', id, value, stage: 'listening' });
      }
    },
  );

  if (cancelled.has(id)) return;

  self.postMessage({ type: 'progress', id, value: 1, stage: 'finding notes' });
  const notes = extractNotes(frames, onsets, settings);
  remember(id, { frames, onsets, settings });
  self.postMessage({ type: 'notes', id, notes });
}

function rethreshold(request: Extract<WorkerRequest, { type: 'thresholds' }>): void {
  const analysis = analyses.get(request.id);
  if (!analysis) {
    self.postMessage({
      type: 'error',
      id: request.id,
      message: 'This part was analysed before; reload the audio to change sensitivity.',
    });
    return;
  }
  analysis.settings = request.settings;
  // Touch the entry so the least recently used analysis is the one evicted.
  analyses.delete(request.id);
  analyses.set(request.id, analysis);
  self.postMessage({ type: 'notes', id: request.id, notes: extractNotes(analysis.frames, analysis.onsets, request.settings) });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'cancel') {
    cancelled.add(request.id);
    return;
  }

  const run = request.type === 'transcribe' ? transcribe(request) : Promise.resolve(rethreshold(request));

  run.catch((error: unknown) => {
    if (error instanceof Error && error.message === 'cancelled') {
      cancelled.delete(request.id);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: 'error', id: request.id, message });
  });
};
