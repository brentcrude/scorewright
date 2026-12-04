import type { CSSProperties } from 'react';
import { keyName } from '../lib/notation/key';
import type { DetectedDefaults } from '../lib/pipeline';
import type { NoteSettings, ScoreSettings } from '../lib/types';

interface Props {
  noteSettings: NoteSettings;
  onNoteSettings: (patch: Partial<NoteSettings>) => void;
  scoreSettings: ScoreSettings;
  onScoreSettings: (patch: Partial<ScoreSettings>) => void;
  maxSeconds: number;
  onMaxSeconds: (value: number) => void;
  detected: DetectedDefaults | null;
  autoDetect: boolean;
  onAutoDetect: (value: boolean) => void;
  separateMix: boolean;
  onSeparateMix: (value: boolean) => void;
  onDetect: () => void;
  hasAudio: boolean;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function noteName(pitch: number): string {
  return `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;
}

function pct(value: number, min: number, max: number): number {
  return ((value - min) / (max - min)) * 100;
}

const SIGNATURES: number[] = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];

export function Controls(props: Props) {
  const { noteSettings, scoreSettings, onNoteSettings, onScoreSettings, detected } = props;

  return (
    <section className="panel controls">
      <div className="panel-head">
        <h2>Notation</h2>
        <span className="muted">changes re-export instantly</span>
      </div>

      <div className="grid-2">
        <label className="field">
          <span>Tempo</span>
          <div className="inline">
            <input
              type="number"
              min={40}
              max={220}
              step={0.5}
              value={scoreSettings.bpm}
              onChange={(event) => onScoreSettings({ bpm: clamp(Number(event.target.value), 30, 260) })}
            />
            <span className="unit">BPM</span>
          </div>
        </label>

        <label className="field">
          <span>Time signature</span>
          <select
            value={scoreSettings.beatsPerBar}
            onChange={(event) => onScoreSettings({ beatsPerBar: Number(event.target.value) })}
          >
            {[2, 3, 4, 5, 6, 7].map((beats) => (
              <option key={beats} value={beats}>
                {beats}/4
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Key</span>
          <select
            value={`${scoreSettings.keyFifths}|${scoreSettings.keyMode}`}
            onChange={(event) => {
              const [fifths, mode] = event.target.value.split('|');
              onScoreSettings({ keyFifths: Number(fifths), keyMode: mode === 'minor' ? 'minor' : 'major' });
            }}
          >
            <optgroup label="Major">
              {SIGNATURES.map((fifths) => (
                <option key={`ma-${fifths}`} value={`${fifths}|major`}>
                  {keyName(fifths, 'major')}
                </option>
              ))}
            </optgroup>
            <optgroup label="Minor">
              {SIGNATURES.map((fifths) => (
                <option key={`mi-${fifths}`} value={`${fifths}|minor`}>
                  {keyName(fifths, 'minor')}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <label className="field">
          <span>Grid</span>
          <select
            value={scoreSettings.grid}
            onChange={(event) => onScoreSettings({ grid: Number(event.target.value) === 2 ? 2 : 4 })}
          >
            <option value={2}>1/8 notes</option>
            <option value={4}>1/16 notes</option>
          </select>
        </label>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={props.autoDetect}
          onChange={(event) => props.onAutoDetect(event.target.checked)}
        />
        Detect tempo and key automatically
      </label>

      {detected ? (
        <p className="hint">
          Heard {Math.round(detected.bpm)} BPM in {keyName(detected.fifths, detected.mode)}.
          {' '}
          <button className="link" onClick={props.onDetect} disabled={!props.hasAudio}>
            use it
          </button>
        </p>
      ) : null}

      <div className="grid-2">
        <label className="field">
          <span>First downbeat</span>
          <div className="inline">
            <input
              type="number"
              step={0.01}
              value={scoreSettings.phaseSeconds}
              onChange={(event) => onScoreSettings({ phaseSeconds: clamp(Number(event.target.value), -5, 5) })}
            />
            <span className="unit">s</span>
          </div>
        </label>

        <label className="field">
          <span>Trim silence under</span>
          <div className="inline">
            <input
              type="range"
              min={0}
              max={0.35}
              step={0.01}
              value={scoreSettings.minVelocity}
              onChange={(event) => onScoreSettings({ minVelocity: Number(event.target.value) })}
            />
            <span className="unit">{Math.round(scoreSettings.minVelocity * 100)}%</span>
          </div>
        </label>
      </div>

      <label className="field">
        <span>
          Grand-staff split point <b>{noteName(scoreSettings.splitPitch)}</b>
        </span>
        <input
          type="range"
          min={48}
          max={72}
          step={1}
          value={scoreSettings.splitPitch}
          onChange={(event) => onScoreSettings({ splitPitch: Number(event.target.value) })}
        />
      </label>

      <label className="check">
        <input
          type="checkbox"
          checked={scoreSettings.forceGrandStaff}
          onChange={(event) => onScoreSettings({ forceGrandStaff: event.target.checked })}
        />
        Always use grand staff for polyphonic parts
      </label>

      <div className="panel-head sub">
        <h2>Separation</h2>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={props.separateMix}
          onChange={(event) => props.onSeparateMix(event.target.checked)}
        />
        Split a full mix into vocals, bass and keys
      </label>
      <p className="hint">
        Vocals come from the stereo centre, bass from the low band, and keys from everything left. Applies to the next
        full mix you add; drums are not separated into a part.
      </p>

      <div className="panel-head sub">
        <h2>Listening</h2>
      </div>

      <label className="field">
        <span>How much of the file to transcribe</span>
        <select value={props.maxSeconds} onChange={(event) => props.onMaxSeconds(Number(event.target.value))}>
          <option value={0}>Whole file</option>
          <option value={30}>First 30 seconds</option>
          <option value={60}>First minute</option>
          <option value={120}>First two minutes</option>
        </select>
      </label>
      <p className="hint">
        Applies to the next file you add. The split parts are listened to at the same time, so a full song takes about
        as long as its slowest stem on the CPU.
      </p>

      <div className="panel-head sub">
        <h2>Sensitivity</h2>
      </div>

      <Slider
        label="Note onsets"
        hint="Higher means fewer, more confident attacks"
        value={noteSettings.onsetThreshold}
        min={0.1}
        max={0.9}
        step={0.01}
        display={noteSettings.onsetThreshold.toFixed(2)}
        onChange={(value) => onNoteSettings({ onsetThreshold: value })}
      />
      <Slider
        label="Note sustain"
        hint="Higher cuts ringing tails and reverb"
        value={noteSettings.frameThreshold}
        min={0.1}
        max={0.9}
        step={0.01}
        display={noteSettings.frameThreshold.toFixed(2)}
        onChange={(value) => onNoteSettings({ frameThreshold: value })}
      />
      <Slider
        label="Shortest note"
        hint="Filters grace-note noise"
        value={noteSettings.minNoteLengthMs}
        min={30}
        max={300}
        step={5}
        display={`${Math.round(noteSettings.minNoteLengthMs)} ms`}
        onChange={(value) => onNoteSettings({ minNoteLengthMs: value })}
      />

      <div className="grid-2">
        <label className="field">
          <span>Lowest pitch</span>
          <select value={noteSettings.minPitch} onChange={(event) => onNoteSettings({ minPitch: Number(event.target.value) })}>
            {[24, 28, 31, 36, 40, 43, 48].map((pitch) => (
              <option key={pitch} value={pitch}>
                {noteName(pitch)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Highest pitch</span>
          <select value={noteSettings.maxPitch} onChange={(event) => onNoteSettings({ maxPitch: Number(event.target.value) })}>
            {[72, 79, 84, 88, 91, 96, 100].map((pitch) => (
              <option key={pitch} value={pitch}>
                {noteName(pitch)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}

interface SliderProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

function Slider({ label, hint, value, min, max, step, display, onChange }: SliderProps) {
  return (
    <label className="field slider">
      <span>
        {label} <b>{display}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${pct(value, min, max)}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <em>{hint}</em>
    </label>
  );
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
