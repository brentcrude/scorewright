import { mkdirSync, writeFileSync } from 'node:fs';
import { buildScore } from '../src/lib/pipeline';
import { toMidi } from '../src/lib/export/midi';
import { toCompressedMusicXml } from '../src/lib/export/mxl';
import { toMusicXml } from '../src/lib/export/musicxml';
import type { RawNote, RawPart, ScoreSettings } from '../src/lib/types';

mkdirSync('out', { recursive: true });

let nextId = 1;
function note(start: number, duration: number, pitch: number, velocity = 0.8): RawNote {
  return { id: nextId++, start, duration, pitch, velocity };
}

const bpm = 96;
const beat = 60 / bpm;
const bar = 3 * beat;

// A melody with a note held across a barline (forces a tie), 8th-note motion
// and a gap that must become a rest.
const melody: RawNote[] = [
  note(0, beat, 67),
  note(beat, beat / 2, 69),
  note(beat + beat / 2, beat / 2, 71),
  note(2 * beat, bar * 0.5, 72), // crosses into bar 2
  note(2 * bar + 0.01, beat, 74),
  note(2 * bar + beat, beat, 76),
  note(2 * bar + 2 * beat, beat, 77),
];

// A keyboard part: chords plus a walking bass line, wide enough for a grand staff.
const keys: RawNote[] = [];
for (let index = 0; index < 6; index += 1) {
  const start = index * bar;
  keys.push(note(start, bar, 36 + index)); // bass staff
  keys.push(note(start, bar * 0.5, 60 + index));
  keys.push(note(start, bar * 0.5, 64 + index));
  keys.push(note(start, bar * 0.5, 67 + index));
  keys.push(note(start + bar * 0.5, bar * 0.5, 62 + index, 0.5));
}

// A bass line in 3/4 with a quarter rest at the end of every bar.
const bass: RawNote[] = [];
for (let index = 0; index < 6; index += 1) {
  bass.push(note(index * bar, beat, 40 + (index % 4)));
  bass.push(note(index * bar + beat, beat, 43 + (index % 3)));
}

const settings: ScoreSettings = {
  bpm,
  beatsPerBar: 3,
  beatUnit: 4,
  grid: 4,
  phaseSeconds: 0,
  keyFifths: -3,
  keyMode: 'minor',
  splitPitch: 60,
  minVelocity: 0.05,
  forceGrandStaff: false,
};

const parts: RawPart[] = [
  { id: 'part-1', name: 'Lead vocal', kind: 'vocals', sourceName: 'vocal.wav', notes: melody, durationSeconds: 18 },
  { id: 'part-2', name: 'Keys', kind: 'keys', sourceName: 'keys.wav', notes: keys, durationSeconds: 18 },
  { id: 'part-3', name: 'Bass', kind: 'bass', sourceName: 'bass.wav', notes: bass, durationSeconds: 18 },
];

const { score, display } = buildScore(parts, settings, 'Test arrangement');

writeFileSync('out/test.musicxml', toMusicXml(score));
writeFileSync('out/test.mxl', toCompressedMusicXml(score));
writeFileSync('out/test.mid', toMidi(score));

const xml = toMusicXml(score);
const noteCount = (xml.match(/<note>/g) ?? []).length;
const tieStarts = (xml.match(/<tie type="start"\/>/g) ?? []).length;
const backups = (xml.match(/<backup>/g) ?? []).length;
const staves = (xml.match(/<staves>2<\/staves>/g) ?? []).length;

console.log(
  JSON.stringify(
    {
      parts: score.parts.length,
      measures: score.parts.map((part) => part.measures.length),
      displayNotes: display.length,
      clefs: score.parts.map((part) => part.clef),
      xmlNotes: noteCount,
      tieStarts,
      backups,
      doubleStaffParts: staves,
      xmlBytes: xml.length,
      midiBytes: toMidi(score).length,
    },
    null,
    2,
  ),
);
