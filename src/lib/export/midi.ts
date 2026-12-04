import { PART_KINDS } from '../types';
import type { Score } from '../types';

const PPQ = 480;

/** Standard MIDI file, format 1, one track per part plus a conductor track. */
export function toMidi(score: Score): Uint8Array {
  const ticksPerQuarter = PPQ;
  const tracks: number[][] = [conductorTrack(score)];

  score.parts.forEach((part, index) => {
    const info = PART_KINDS[part.kind];
    const events: { tick: number; order: number; bytes: number[] }[] = [];

    events.push({ tick: 0, order: -1, bytes: metaText(0x03, part.name) });
    events.push({ tick: 0, order: -1, bytes: [0xc0 | (index % 16), info.program & 0x7f] });

    for (const measure of part.measures) {
      for (const voice of measure.voices) {
        for (const note of voice.notes) {
          const start = Math.round(note.start * ticksPerQuarter);
          const end = Math.round((note.start + note.duration) * ticksPerQuarter);
          const pitch = Math.max(0, Math.min(127, note.pitch));
          events.push({ tick: start, order: 1, bytes: [0x90 | (index % 16), pitch, 80] });
          events.push({ tick: end, order: 0, bytes: [0x80 | (index % 16), pitch, 0] });
        }
      }
    }

    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const bytes: number[] = [];
    let previousTick = 0;
    for (const event of events) {
      bytes.push(...variableLength(event.tick - previousTick), ...event.bytes);
      previousTick = event.tick;
    }
    bytes.push(0x00, 0xff, 0x2f, 0x00);
    tracks.push(trackChunk(bytes));
  });

  const header = [
    0x4d, 0x54, 0x68, 0x64,
    0, 0, 0, 6,
    0, 1,
    (tracks.length >> 8) & 0xff, tracks.length & 0xff,
    (ticksPerQuarter >> 8) & 0xff, ticksPerQuarter & 0xff,
  ];

  return new Uint8Array([...header, ...tracks.flat()]);
}

function conductorTrack(score: Score): number[] {
  const microseconds = Math.round(60000000 / Math.max(1, score.bpm));
  const events: number[] = [];
  events.push(...variableLength(0), ...metaText(0x03, score.title));
  events.push(
    0x00, 0xff, 0x51, 0x03,
    (microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff,
  );
  events.push(
    0x00, 0xff, 0x58, 0x04,
    score.beatsPerBar & 0xff,
    Math.round(Math.log2(score.beatUnit)) & 0xff,
    24, 8,
  );
  const sharps = Math.max(-7, Math.min(7, score.keyFifths));
  events.push(0x00, 0xff, 0x59, 0x02, sharps & 0xff, score.keyMode === 'minor' ? 1 : 0);
  events.push(0x00, 0xff, 0x2f, 0x00);
  return trackChunk(events);
}

function trackChunk(bytes: number[]): number[] {
  const length = bytes.length;
  return [
    0x4d, 0x54, 0x72, 0x6b,
    (length >> 24) & 0xff, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff,
    ...bytes,
  ];
}

function metaText(type: number, text: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(text));
  return [0xff, type, ...variableLength(bytes.length), ...bytes];
}

function variableLength(value: number): number[] {
  let buffer = Math.max(0, Math.round(value)) & 0x0fffffff;
  const out = [buffer & 0x7f];
  buffer >>= 7;
  while (buffer > 0) {
    out.unshift((buffer & 0x7f) | 0x80);
    buffer >>= 7;
  }
  return out;
}
