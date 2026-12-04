import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as tf from '@tensorflow/tfjs';
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import { applyEdits, newEdits, noteKey } from '../src/lib/edits';
import type { StemEdits } from '../src/lib/edits';
import { isStereoMix, separateMix, stereoSpread } from '../src/lib/separate/dsp';
import type { NoteSettings, RawNote } from '../src/lib/types';

const RATE = 22050;
const SECONDS = 6;
const LENGTH = RATE * SECONDS;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function checkEdits(): void {
  const model: RawNote[] = [
    { id: 0, start: 1, duration: 0.5, pitch: 60, velocity: 0.5 },
    { id: 1, start: 2, duration: 0.5, pitch: 64, velocity: 0.5 },
    { id: 2, start: 3, duration: 0.5, pitch: 67, velocity: 0.5 },
  ];

  const edits: StemEdits = {
    ...newEdits(),
    moved: { [noteKey(model[1])]: { start: 2.5, pitch: 65 } },
    removed: [noteKey(model[2])],
  };

  const first = applyEdits(model, edits);
  assert(first.length === 2, 'delete should remove one note');
  const moved = first.find((note) => note.id === 1);
  assert(moved && Math.abs(moved.start - 2.5) < 1e-9 && moved.pitch === 65, 'move should apply');
  assert(!first.some((note) => note.id === 2), 'deleted note should stay gone');
  assert(first.every((note) => Boolean(note.sourceKey)), 'edits should record detection keys');

  // Sensitivity change: renumbered detections, one new note, one gone.
  const rerun: RawNote[] = [
    { id: 0, start: 4, duration: 0.5, pitch: 72, velocity: 0.5 },
    { id: 1, start: 2, duration: 0.5, pitch: 64, velocity: 0.5 },
    { id: 2, start: 3, duration: 0.5, pitch: 67, velocity: 0.5 },
  ];
  const second = applyEdits(rerun, edits);
  assert(second.length === 2, 're-run should keep the move and the delete');
  assert(second.some((note) => note.pitch === 65 && Math.abs(note.start - 2.5) < 1e-9), 'move must survive a re-run');
  assert(!second.some((note) => note.pitch === 67), 'delete must survive a re-run');
  assert(second.some((note) => note.pitch === 72), 'new detections must come through');

  const third = applyEdits(applyEdits(model, edits), edits);
  assert(third.length === 2, 'replaying edits must be idempotent');
  assert(third.some((note) => note.pitch === 65), 'idempotent move');

  console.log('edits: move + delete survive a renumbered model re-run');
}

function pannedTone(
  left: Float32Array,
  right: Float32Array,
  frequency: number,
  amplitude: number,
  pan: number,
  partials: number[] = [1],
  vibrato = 0,
): void {
  const angle = ((pan + 1) * Math.PI) / 4;
  const gainLeft = Math.cos(angle);
  const gainRight = Math.sin(angle);
  for (let i = 0; i < LENGTH; i += 1) {
    const time = i / RATE;
    const wobble = vibrato > 0 ? 1 + vibrato * Math.sin(2 * Math.PI * 5 * time) : 1;
    let value = 0;
    for (let p = 0; p < partials.length; p += 1) {
      value += partials[p] * Math.sin(2 * Math.PI * frequency * (p + 1) * wobble * time);
    }
    const fade = Math.min(1, i / 220, (LENGTH - i) / 220);
    left[i] += value * amplitude * gainLeft * fade;
    right[i] += value * amplitude * gainRight * fade;
  }
}

function noiseBursts(left: Float32Array, right: Float32Array): void {
  let seed = 12345;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 2147483648 - 1;
  };

  for (let burst = 0; burst * 0.5 < SECONDS; burst += 1) {
    const start = Math.floor(burst * 0.5 * RATE);
    const pan = burst % 2 === 0 ? -0.9 : 0.9;
    const angle = ((pan + 1) * Math.PI) / 4;
    for (let i = 0; i < 0.03 * RATE; i += 1) {
      const decay = 1 - i / (0.03 * RATE);
      const value = random() * 0.5 * decay;
      if (start + i < LENGTH) {
        left[start + i] += value * Math.cos(angle);
        right[start + i] += value * Math.sin(angle);
      }
    }
  }
}

function synthMix(): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(LENGTH);
  const right = new Float32Array(LENGTH);

  // Bass: E2 with two harmonics, centred.
  pannedTone(left, right, 82.41, 0.42, 0, [1, 0.35, 0.12]);
  // Vocal: A4 with a vibrato and a bright harmonic series, centred.
  pannedTone(left, right, 440, 0.3, 0, [1, 0.45, 0.22, 0.1], 0.004);
  // Keys: a wide Bb major spread, panned either side of the centre.
  pannedTone(left, right, 466.16, 0.2, -0.8);
  pannedTone(left, right, 587.33, 0.2, 0.8);
  pannedTone(left, right, 698.46, 0.16, 0);
  noiseBursts(left, right);

  let peak = 0;
  for (let i = 0; i < LENGTH; i += 1) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = 0.9 / peak;
  for (let i = 0; i < LENGTH; i += 1) {
    left[i] *= gain;
    right[i] *= gain;
  }

  return { left, right };
}

/** Interleaved 16-bit stereo WAV, used as a browser fixture. */
function stereoWav(left: Float32Array, right: Float32Array, rate: number): Buffer {
  const buffer = Buffer.alloc(44 + left.length * 4);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + left.length * 4, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(2, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 4, 28);
  buffer.writeUInt16LE(4, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(left.length * 4, 40);
  let offset = 44;
  for (let i = 0; i < left.length; i += 1) {
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), offset);
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), offset + 2);
    offset += 4;
  }
  return buffer;
}

/** A cheap, non-trivial stereo mix, used to watch peak memory over 2 minutes. */
function longMix(seconds: number): { left: Float32Array; right: Float32Array } {
  const length = RATE * seconds;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = i / RATE;
    const bass = 0.3 * Math.sin(2 * Math.PI * 82.41 * t);
    const vocal = 0.2 * Math.sin(2 * Math.PI * 440 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.7 * t));
    left[i] = bass + vocal + 0.15 * Math.sin(2 * Math.PI * 466.16 * t);
    right[i] = bass + vocal + 0.15 * Math.sin(2 * Math.PI * 587.33 * t);
  }
  return { left, right };
}

function readWav(path: string): Float32Array {
  const buffer = readFileSync(path);
  let offset = 12;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'data') {
      dataOffset = offset + 8;
      dataLength = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset < 0) throw new Error('no data chunk');
  const samples = new Float32Array(dataLength / 2);
  for (let i = 0; i < samples.length; i += 1) samples[i] = buffer.readInt16LE(dataOffset + i * 2) / 32768;
  return samples;
}

async function loadModel(): Promise<BasicPitch> {
  const modelJson = JSON.parse(readFileSync('public/model/model.json', 'utf8'));
  const weightBuffer = readFileSync('public/model/group1-shard1of1.bin');
  const weightData = weightBuffer.buffer.slice(
    weightBuffer.byteOffset,
    weightBuffer.byteOffset + weightBuffer.byteLength,
  );
  const handler = {
    load: async () => ({
      modelTopology: modelJson.modelTopology,
      weightSpecs: modelJson.weightsManifest[0].weights,
      weightData,
      format: modelJson.format,
      generatedBy: modelJson.generatedBy,
      convertedBy: modelJson.convertedBy,
    }),
  };

  await tf.setBackend('cpu');
  await tf.ready();
  const loaded = await tf.loadGraphModel(handler as never);
  return new BasicPitch(Promise.resolve(loaded));
}

const SETTINGS: NoteSettings = {
  onsetThreshold: 0.5,
  frameThreshold: 0.3,
  minNoteLengthMs: 60,
  minPitch: 31,
  maxPitch: 96,
};

async function transcribe(basicPitch: BasicPitch, samples: Float32Array): Promise<RawNote[]> {
  const frames: number[][] = [];
  const onsets: number[][] = [];
  await basicPitch.evaluateModel(
    samples,
    (frameBatch, onsetBatch) => {
      frames.push(...frameBatch);
      onsets.push(...onsetBatch);
    },
    () => undefined,
  );
  const events = outputToNotesPoly(
    frames,
    onsets,
    SETTINGS.onsetThreshold,
    SETTINGS.frameThreshold,
    5,
    true,
  );
  return noteFramesToTime(events).map((note, index) => ({
    id: index,
    start: note.startTimeSeconds,
    duration: note.durationSeconds,
    pitch: Math.round(note.pitchMidi),
    velocity: note.amplitude,
  }));
}

function pitchClass(pitch: number): number {
  return ((pitch % 12) + 12) % 12;
}

async function main(): Promise<void> {
  checkEdits();

  const { left, right } = synthMix();
  mkdirSync('out', { recursive: true });
  writeFileSync('out/mix.wav', stereoWav(left, right, RATE));
  console.log('wrote out/mix.wav');
  if (process.argv.includes('--wav-only')) return;
  console.log(`mix: ${SECONDS}s stereo, spread ${stereoSpread(left, right).toFixed(2)}`);
  assert(isStereoMix(left, right), 'synthetic mix should read as stereo');
  assert(!isStereoMix(left, left), 'identical channels should read as mono');

  const started = Date.now();
  const exact = separateMix(left, right, RATE, () => undefined, { normalise: false });
  const elapsed = Date.now() - started;

  let maxError = 0;
  for (let i = 0; i < LENGTH; i += 1) {
    const mid = (left[i] + right[i]) * 0.5;
    maxError = Math.max(maxError, Math.abs(exact.vocals[i] + exact.bass[i] + exact.keys[i] - mid));
  }
  console.log(`separation: ${elapsed} ms for ${SECONDS}s, reconstruction error ${maxError.toExponential(2)}`);
  assert(maxError < 1e-4, `masks must partition the mix (error ${maxError})`);

  // Blocks must not leave seams: a tiny block size covers several boundaries
  // and has to give the same samples as one pass, margins included.
  const blocked = separateMix(left, right, RATE, () => undefined, { normalise: false, blockFrames: 40 });
  let seamError = 0;
  for (let i = 0; i < LENGTH; i += 1) {
    seamError = Math.max(
      seamError,
      Math.abs(blocked.vocals[i] - exact.vocals[i]),
      Math.abs(blocked.bass[i] - exact.bass[i]),
      Math.abs(blocked.keys[i] - exact.keys[i]),
    );
  }
  console.log(`block edges: max difference ${seamError.toExponential(2)} against a single pass`);
  assert(seamError < 1e-9, `block edges must be seamless (difference ${seamError})`);

  const split = separateMix(left, right, RATE);
  for (const [name, samples] of Object.entries(split)) {
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) {
      peak = Math.max(peak, Math.abs(samples[i]));
      sum += samples[i] * samples[i];
    }
    console.log(`  ${name}: rms ${Math.sqrt(sum / samples.length).toFixed(4)}, peak ${peak.toFixed(3)}`);
    assert(Number.isFinite(sum) && sum > 0, `${name} should carry signal`);
  }

  // A long mix must not grow the working set with its duration: the
  // spectrogram is built and consumed one block at a time.
  const long = longMix(120);
  const baseline = process.memoryUsage().rss;
  let peakRss = baseline;
  const sample = (): void => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  };
  const longStarted = Date.now();
  const longSplit = separateMix(long.left, long.right, RATE, sample, { normalise: false });
  sample();
  const usedMb = (peakRss - baseline) / 1048576;
  console.log(`long mix: 120s split in ${Date.now() - longStarted} ms, peak ${usedMb.toFixed(0)} MB of buffers`);
  let longError = 0;
  for (let i = 0; i < long.left.length; i += 1) {
    const mid = (long.left[i] + long.right[i]) * 0.5;
    longError = Math.max(longError, Math.abs(longSplit.vocals[i] + longSplit.bass[i] + longSplit.keys[i] - mid));
  }
  assert(longError < 1e-4, `a long mix must still partition exactly (error ${longError})`);
  assert(usedMb < 200, `a 120s split must stay within 200 MB of buffers (used ${usedMb.toFixed(0)} MB)`);

  const basicPitch = await loadModel();
  const expectations: { name: keyof typeof split; pitchClass: number; label: string }[] = [
    { name: 'vocals', pitchClass: 9, label: 'A' },
    { name: 'bass', pitchClass: 4, label: 'E' },
    { name: 'keys', pitchClass: 10, label: 'Bb' },
    { name: 'keys', pitchClass: 2, label: 'D' },
  ];
  const detected: Record<string, RawNote[]> = {};

  for (const name of ['vocals', 'bass', 'keys'] as const) {
    const notes = await transcribe(basicPitch, split[name]);
    detected[name] = notes;
    console.log(
      `  ${name} notes:`,
      notes.map((note) => `${note.pitch}@${note.start.toFixed(2)}`).join(' ') || '(none)',
    );
    assert(notes.length > 0, `${name} stem should produce notes`);
  }

  for (const expectation of expectations) {
    const notes = detected[expectation.name];
    assert(
      notes.some((note) => pitchClass(note.pitch) === expectation.pitchClass),
      `${expectation.name} should contain ${expectation.label}`,
    );
  }

  const keysPitches = new Set(detected.keys.map((note) => note.pitch));
  console.log(`keys pitch set: ${[...keysPitches].sort((a, b) => a - b).join(', ')}`);
  console.log('separation + transcription: each part carries its own source');

  // The reference arpeggio still round-trips through the model after the
  // decode/worker changes (guards the shared transcribe path).
  try {
    const samples = readWav('out/arpeggio.wav');
    const notes = await transcribe(basicPitch, samples);
    console.log(`arpeggio regression: ${notes.length} notes`);
    assert(notes.length > 0, 'arpeggio should still produce notes');
  } catch (error) {
    if (error instanceof Error && error.message.includes('ENOENT')) console.log('arpeggio regression: fixture absent, skipped');
    else throw error;
  }
}

main().catch((error) => {
  console.error('\nFAILED:', error);
  process.exit(1);
});
