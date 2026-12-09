import type { Clef, Measure, MeasureVoice, NotatedNote, NotatedRest, PartKind, QuantizedNote, ScorePart } from '../types';

export interface PartBuildOptions {
  id: string;
  name: string;
  kind: PartKind;
  notes: QuantizedNote[];
  beatsPerBar: number;
  splitPitch: number;
  forceGrandStaff: boolean;
}

interface Layout {
  clef: Clef;
  staves: 1 | 2;
  voicesPerStaff: number;
}

const EPS = 1e-6;

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function chooseLayout(kind: PartKind, notes: QuantizedNote[], splitPitch: number, forceGrandStaff: boolean): Layout {
  if (kind === 'vocals' || kind === 'melody') {
    return { clef: 'treble', staves: 1, voicesPerStaff: 1 };
  }
  if (kind === 'bass') {
    return { clef: 'bass', staves: 1, voicesPerStaff: 1 };
  }

  if (notes.length === 0) return { clef: 'treble', staves: 1, voicesPerStaff: 2 };

  const pitches = notes.map((note) => note.pitch);
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const usesBothHands = low < splitPitch - 2 && high > splitPitch + 2;
  const wide = high - low > 20;
  const grand = forceGrandStaff || (usesBothHands && wide) || low < 48;

  return grand
    ? { clef: 'grand', staves: 2, voicesPerStaff: 2 }
    : { clef: 'treble', staves: 1, voicesPerStaff: 2 };
}

interface Segment {
  id: number;
  start: number;
  duration: number;
  pitch: number;
  staff: number;
  voice: number;
  tieStop: boolean;
  tieStart: boolean;
}

export function buildPart(options: PartBuildOptions): ScorePart {
  const { notes, beatsPerBar } = options;
  const layout = chooseLayout(options.kind, notes, options.splitPitch, options.forceGrandStaff);

  const segments: Segment[] = [];
  for (const note of notes) {
    const staff = layout.staves === 2 ? (note.pitch >= options.splitPitch ? 1 : 2) : 1;
    let position = note.start;
    let remaining = note.duration;
    let first = true;

    while (remaining > EPS) {
      const barEnd = (Math.floor(position / beatsPerBar + EPS) + 1) * beatsPerBar;
      const length = Math.min(remaining, barEnd - position);
      if (length <= EPS) break;
      segments.push({
        id: note.id,
        start: round4(position),
        duration: round4(length),
        pitch: note.pitch,
        staff,
        voice: 0,
        tieStop: !first,
        tieStart: remaining - length > EPS,
      });
      position += length;
      remaining -= length;
      first = false;
    }
  }

  segments.sort((a, b) => a.staff - b.staff || a.start - b.start || a.pitch - b.pitch);
  assignVoices(segments, layout.voicesPerStaff);

  const totalBeats = segments.reduce((max, segment) => Math.max(max, segment.start + segment.duration), 0);
  const barCount = Math.max(1, Math.ceil(totalBeats / beatsPerBar - EPS));
  const measures: Measure[] = [];
  const usedVoices = new Map<number, number>();

  for (let index = 0; index < barCount; index += 1) {
    const measureStart = index * beatsPerBar;
    const measureEnd = measureStart + beatsPerBar;
    const staffs = new Set(segments.filter((s) => s.start < measureEnd - EPS && s.start + s.duration > measureStart + EPS).map((s) => s.staff));

    const voices: MeasureVoice[] = [];
    const staffList = [...staffs].sort((a, b) => a - b);

    for (const staff of staffList) {
      const staffSegments = segments.filter((s) => s.staff === staff);
      const voiceIndexes = [...new Set(staffSegments.map((s) => s.voice))].sort((a, b) => a - b);

      for (const voiceIndex of voiceIndexes) {
        const inMeasure = staffSegments
          .filter((s) => s.voice === voiceIndex && s.start < measureEnd - EPS && s.start + s.duration > measureStart + EPS)
          .map<NotatedNote>((s) => ({
            id: s.id,
            start: s.start,
            duration: s.duration,
            pitch: s.pitch,
            voice: 0,
            staff,
            tieStart: s.tieStart,
            tieStop: s.tieStop,
          }));

        const voiceNumber = staff === 1 ? voiceIndex + 1 : voiceIndex + 3;
        usedVoices.set(voiceNumber, staff);
        // Every voice fills its bar: importers read a short voice as a missing
        // rest, and some drop the notes after it.
        voices.push(buildVoice(voiceNumber, staff, inMeasure, measureStart, measureEnd, true));
      }
    }

    if (voices.length === 0) {
      voices.push({
        voice: 1,
        staff: 1,
        notes: [],
        rests: [{ start: measureStart, duration: beatsPerBar, voice: 1, staff: 1 }],
      });
      usedVoices.set(1, 1);
    }

    measures.push({ index, voices });
  }

  return {
    id: options.id,
    name: options.name,
    kind: options.kind,
    clef: layout.clef,
    staves: layout.staves,
    measures,
    voices: [...usedVoices.entries()].map(([voice, staff]) => ({ voice, staff })).sort((a, b) => a.voice - b.voice),
    noteCount: segments.length,
  };
}

function assignVoices(segments: Segment[], voicesPerStaff: number): void {
  const byStaff = new Map<number, Segment[]>();
  for (const segment of segments) {
    const list = byStaff.get(segment.staff) ?? [];
    list.push(segment);
    byStaff.set(segment.staff, list);
  }

  for (const list of byStaff.values()) {
    const ends = new Array<number>(voicesPerStaff).fill(-Infinity);
    let index = 0;

    while (index < list.length) {
      const start = list[index].start;
      let groupEnd = index;
      while (groupEnd + 1 < list.length && Math.abs(list[groupEnd + 1].start - start) < EPS) groupEnd += 1;

      let voice = ends.findIndex((end) => end <= start + EPS);
      if (voice === -1) {
        voice = 0;
        for (let v = 1; v < ends.length; v += 1) if (ends[v] < ends[voice]) voice = v;
      }

      let latestEnd = ends[voice];
      for (let i = index; i <= groupEnd; i += 1) {
        list[i].voice = voice;
        latestEnd = Math.max(latestEnd, list[i].start + list[i].duration);
      }
      ends[voice] = latestEnd;
      index = groupEnd + 1;
    }
  }
}

function buildVoice(
  voice: number,
  staff: number,
  notes: NotatedNote[],
  measureStart: number,
  measureEnd: number,
  padToEnd: boolean,
): MeasureVoice {
  const sorted = notes
    .map((note) => ({ ...note, voice, staff }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);

  // Trim overlaps inside a voice, but never separate a chord.
  for (let i = 0; i < sorted.length; i += 1) {
    const note = sorted[i];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const next = sorted[j];
      if (Math.abs(next.start - note.start) < EPS) continue;
      if (note.start + note.duration > next.start + EPS) {
        note.duration = round4(next.start - note.start);
      }
      break;
    }
  }

  // MusicXML chords carry one duration: only the first note of a chord advances
  // the bar. Give every note in a chord the group's longest value, otherwise a
  // short base note cuts the bar short by the difference.
  for (let i = 0; i < sorted.length; ) {
    const start = sorted[i].start;
    let end = start + sorted[i].duration;
    let last = i;
    while (last + 1 < sorted.length && Math.abs(sorted[last + 1].start - start) < EPS) {
      last += 1;
      end = Math.max(end, sorted[last].start + sorted[last].duration);
    }
    for (let k = i; k <= last; k += 1) sorted[k].duration = round4(end - start);
    i = last + 1;
  }

  const rests: NotatedRest[] = [];
  const starts = [...new Set(sorted.map((note) => note.start))].sort((a, b) => a - b);

  let cursor = measureStart;
  for (const start of starts) {
    if (start > cursor + EPS) {
      rests.push({ start: cursor, duration: round4(start - cursor), voice, staff });
    }
    const group = sorted.filter((note) => Math.abs(note.start - start) < EPS);
    cursor = Math.max(cursor, ...group.map((note) => note.start + note.duration));
  }

  if (padToEnd && cursor < measureEnd - EPS) {
    rests.push({ start: cursor, duration: round4(measureEnd - cursor), voice, staff });
  }

  return { voice, staff, notes: sorted, rests };
}

/** A silent measure, used to pad parts to the length of the longest part. */
export function emptyMeasure(index: number, beatsPerBar: number): Measure {
  const start = index * beatsPerBar;
  return {
    index,
    voices: [
      {
        voice: 1,
        staff: 1,
        notes: [],
        rests: [{ start, duration: beatsPerBar, voice: 1, staff: 1 }],
      },
    ],
  };
}
