import { readFileSync, writeFileSync } from 'node:fs';
import * as tf from '@tensorflow/tfjs';
import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import { buildScore, detectDefaults } from '../src/lib/pipeline';
import { toMusicXml } from '../src/lib/export/musicxml';
import type { NoteSettings, RawNote, RawPart } from '../src/lib/types';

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
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = buffer.readInt16LE(dataOffset + i * 2) / 32768;
  }
  return samples;
}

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

async function main() {
  await tf.setBackend('cpu');
  await tf.ready();

  const samples = readWav('out/arpeggio.wav');
  console.log(`loaded ${(samples.length / 22050).toFixed(2)}s of audio`);

  const loaded = await tf.loadGraphModel(handler as never);
  const basicPitch = new BasicPitch(Promise.resolve(loaded));

  const settings: NoteSettings = {
    onsetThreshold: 0.5,
    frameThreshold: 0.3,
    minNoteLengthMs: 60,
    minPitch: 31,
    maxPitch: 96,
  };

  const frames: number[][] = [];
  const onsets: number[][] = [];
  const started = Date.now();
  let windows = 0;

  await basicPitch.evaluateModel(
    samples,
    (frameBatch, onsetBatch) => {
      windows += 1;
      frames.push(...frameBatch);
      onsets.push(...onsetBatch);
    },
    (value) => {
      if (value > 0 && value < 1) process.stdout.write(`\r  ${(value * 100).toFixed(0)}%`);
    },
  );

  console.log(`\r  inference: ${windows} windows, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(`  output: ${frames.length} frames x ${frames[0]?.length ?? 0} bins`);

  const events = outputToNotesPoly(frames, onsets, settings.onsetThreshold, settings.frameThreshold, 5, true);
  const timed = noteFramesToTime(events);

  const notes: RawNote[] = timed.map((note, index) => ({
    id: index,
    start: note.startTimeSeconds,
    duration: note.durationSeconds,
    pitch: Math.round(note.pitchMidi),
    velocity: note.amplitude,
  }));

  console.log(
    '  notes:',
    notes.map((note) => `${note.pitch}@${note.start.toFixed(2)}+${note.duration.toFixed(2)}`).join(' '),
  );

  if (notes.length === 0) throw new Error('model produced no notes');

  const durationSeconds = samples.length / 22050;

  const part: RawPart = {
    id: 'part-1',
    name: 'Arpeggio',
    kind: 'other',
    sourceName: 'arpeggio.wav',
    notes,
    durationSeconds,
  };

  const defaults = detectDefaults([part], 4);
  console.log(`  tempo: ${defaults.bpm} BPM at ${defaults.phase}s (confidence ${defaults.tempoConfidence.toFixed(2)})`);
  console.log(`  key: fifths=${defaults.fifths} ${defaults.mode} (confidence ${defaults.keyConfidence.toFixed(2)})`);

  const { score, display } = buildScore(
    [part],
    {
      bpm: defaults.bpm,
      beatsPerBar: 4,
      beatUnit: 4,
      grid: 4,
      phaseSeconds: defaults.phase,
      keyFifths: defaults.fifths,
      keyMode: defaults.mode,
      splitPitch: 60,
      minVelocity: 0.05,
      forceGrandStaff: false,
    },
    'Arpeggio',
  );

  writeFileSync('out/e2e.musicxml', toMusicXml(score));
  console.log(`  score: ${display.length} displayed notes, ${score.parts[0].measures.length} measures`);
  console.log('wrote out/e2e.musicxml');
}

main().catch((error) => {
  console.error('\nFAILED:', error);
  process.exit(1);
});
