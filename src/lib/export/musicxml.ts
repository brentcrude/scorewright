import { PART_KINDS } from '../types';
import type { Measure, MeasureVoice, NotatedNote, Score, ScorePart } from '../types';
import { splitDuration, valueFor } from '../notation/durations';
import { spellPitch } from '../notation/key';
import type { Spelling } from '../notation/key';

/** Divisions per quarter note. 480 keeps 16ths exact and triplet-friendly. */
const DIVISIONS = 480;
const EPS = 1e-6;

export function toMusicXml(score: Score): string {
  const xml: string[] = [];
  xml.push('<?xml version="1.0" encoding="UTF-8"?>');
  xml.push('<score-partwise version="4.0">');
  xml.push(`<work><work-title>${escapeXml(score.title)}</work-title></work>`);
  xml.push(`<movement-title>${escapeXml(score.title)}</movement-title>`);
  xml.push(
    `<identification><encoding><software>Scorewright</software><encoding-date>${new Date()
      .toISOString()
      .slice(0, 10)}</encoding-date></encoding></identification>`,
  );
  xml.push(`<part-list>${partListXml(score)}</part-list>`);

  score.parts.forEach((part, index) => {
    xml.push(`<part id="${part.id}">`);
    for (const measure of part.measures) {
      xml.push(measureXml(part, measure, score, index));
    }
    xml.push('</part>');
  });

  xml.push('</score-partwise>');
  return xml.join('\n');
}

function partListXml(score: Score): string {
  const out: string[] = [];
  const grouped = score.parts.length > 1;

  if (grouped) {
    out.push('<part-group type="start" number="1"><group-symbol>bracket</group-symbol></part-group>');
  }

  score.parts.forEach((part, index) => {
    const info = PART_KINDS[part.kind];
    const channel = index + 1;
    out.push(
      `<score-part id="${part.id}">` +
        `<part-name>${escapeXml(part.name)}</part-name>` +
        `<part-abbreviation>${escapeXml(info.short)}</part-abbreviation>` +
        `<score-instrument id="${part.id}-I1"><instrument-name>${escapeXml(info.label)}</instrument-name></score-instrument>` +
        `<midi-instrument id="${part.id}-I1"><midi-channel>${channel}</midi-channel><midi-program>${
          info.program + 1
        }</midi-program><volume>80</volume><pan>0</pan></midi-instrument>` +
        '</score-part>',
    );
  });

  if (grouped) out.push('<part-group type="stop" number="1"/>');
  return out.join('');
}

function fullAttributesXml(part: ScorePart, score: Score): string {
  const out: string[] = [];
  out.push(`<divisions>${DIVISIONS}</divisions>`);
  out.push(`<key><fifths>${score.keyFifths}</fifths><mode>${score.keyMode}</mode></key>`);
  out.push(`<time><beats>${score.beatsPerBar}</beats><beat-type>${score.beatUnit}</beat-type></time>`);
  if (part.staves === 2) {
    out.push('<staves>2</staves>');
    out.push('<clef number="1"><sign>G</sign><line>2</line></clef>');
    out.push('<clef number="2"><sign>F</sign><line>4</line></clef>');
  } else if (part.clef === 'bass') {
    out.push('<clef><sign>F</sign><line>4</line></clef>');
  } else {
    out.push('<clef><sign>G</sign><line>2</line></clef>');
  }
  return `<attributes>${out.join('')}</attributes>`;
}

function tempoXml(score: Score): string {
  const unit = score.beatUnit === 8 ? 'eighth' : 'quarter';
  return (
    '<direction placement="above"><direction-type><metronome>' +
    `<beat-unit>${unit}</beat-unit><per-minute>${Math.round(score.bpm)}</per-minute>` +
    `</metronome></direction-type><sound tempo="${score.bpm}"/></direction>`
  );
}

function measureXml(part: ScorePart, measure: Measure, score: Score, partIndex: number): string {
  const measureStart = measure.index * score.beatsPerBar;
  const out: string[] = [`<measure number="${measure.index + 1}">`];

  if (measure.index === 0) {
    out.push(fullAttributesXml(part, score));
    if (partIndex === 0) out.push(tempoXml(score));
  }

  let cursor = 0;
  measure.voices.forEach((voice, voiceIndex) => {
    if (voiceIndex > 0 && cursor > 0) {
      out.push(`<backup><duration>${toTicks(cursor)}</duration></backup>`);
    }
    const rendered = renderVoice(voice, measureStart, score, part);
    out.push(...rendered.xml);
    cursor = rendered.end;
  });

  if (measure.index === part.measures.length - 1) {
    out.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
  }

  out.push('</measure>');
  return out.join('');
}

interface VoiceRender {
  xml: string[];
  end: number;
}

function renderVoice(voice: MeasureVoice, measureStart: number, score: Score, part: ScorePart): VoiceRender {
  const xml: string[] = [];
  // Notes on one onset form a chord and are rendered as one unit: MusicXML
  // only advances the bar on the first note of a chord, so every member must
  // take the same segments. Splitting members separately added time.
  const items: { start: number; duration: number; notes?: NotatedNote[] }[] = [];

  const notes = [...voice.notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  for (const note of notes) {
    const last = items[items.length - 1];
    if (last && last.notes && Math.abs(last.start - note.start) < EPS) {
      last.notes.push(note);
      last.duration = Math.max(last.duration, note.duration);
    } else {
      items.push({ start: note.start, duration: note.duration, notes: [note] });
    }
  }
  for (const rest of voice.rests) items.push({ start: rest.start, duration: rest.duration });
  items.sort((a, b) => a.start - b.start || (a.notes ? 0 : 1) - (b.notes ? 0 : 1));

  let end = 0;
  let previousPitch: number | undefined;
  const wholeMeasureRest =
    voice.notes.length === 0 &&
    voice.rests.length === 1 &&
    Math.abs(voice.rests[0].start - measureStart) < EPS &&
    Math.abs(voice.rests[0].duration - score.beatsPerBar) < EPS;

  for (const item of items) {
    if (item.notes) {
      const segments = splitDuration(item.start - measureStart, item.duration, score.beatsPerBar);

      segments.forEach((beats, index) => {
        const value = valueFor(beats);
        item.notes!.forEach((note, member) => {
          const spelling = spellPitch(note.pitch, score.keyFifths, score.keyMode, previousPitch);
          previousPitch = note.pitch;
          xml.push(
            noteXml({
              chord: member > 0,
              spelling,
              duration: beats,
              type: value?.type ?? 'quarter',
              dots: value?.dots ?? 0,
              voice: voice.voice,
              staff: voice.staff,
              staves: part.staves,
              tieStop: index > 0 || note.tieStop,
              tieStart: index < segments.length - 1 || note.tieStart,
            }),
          );
        });
      });
    } else {
      const segments = wholeMeasureRest
        ? [score.beatsPerBar]
        : splitDuration(item.start - measureStart, item.duration, score.beatsPerBar);

      segments.forEach((beats) => {
        const value = valueFor(beats);
        xml.push(
          noteXml({
            rest: true,
            measureRest: wholeMeasureRest,
            duration: beats,
            type: value?.type ?? 'quarter',
            dots: value?.dots ?? 0,
            voice: voice.voice,
            staff: voice.staff,
            staves: part.staves,
            tieStart: false,
            tieStop: false,
          }),
        );
      });
      previousPitch = undefined;
    }

    end = Math.max(end, item.start - measureStart + item.duration);
  }

  return { xml, end };
}

interface NoteXmlOptions {
  chord?: boolean;
  rest?: boolean;
  measureRest?: boolean;
  spelling?: Spelling;
  duration: number;
  type: string;
  dots: number;
  voice: number;
  staff: number;
  staves: number;
  tieStart: boolean;
  tieStop: boolean;
}

function noteXml(options: NoteXmlOptions): string {
  const out: string[] = [];
  if (options.chord) out.push('<chord/>');

  if (options.rest) {
    out.push(options.measureRest ? '<rest measure="yes"/>' : '<rest/>');
  } else if (options.spelling) {
    const { step, alter, octave } = options.spelling;
    out.push(`<pitch><step>${step}</step>${alter !== 0 ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`);
  }

  out.push(`<duration>${toTicks(options.duration)}</duration>`);
  if (options.tieStop) out.push('<tie type="stop"/>');
  if (options.tieStart) out.push('<tie type="start"/>');
  out.push(`<voice>${options.voice}</voice>`);
  out.push(`<type>${options.type}</type>`);
  for (let i = 0; i < options.dots; i += 1) out.push('<dot/>');
  if (options.staves === 2) out.push(`<staff>${options.staff}</staff>`);

  const ties: string[] = [];
  if (options.tieStop) ties.push('<tied type="stop"/>');
  if (options.tieStart) ties.push('<tied type="start"/>');
  if (ties.length > 0) out.push(`<notations>${ties.join('')}</notations>`);

  return `<note>${out.join('')}</note>`;
}

function toTicks(beats: number): number {
  return Math.round(beats * DIVISIONS);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
