import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Controls } from './components/Controls';
import { Dropzone } from './components/Dropzone';
import { Licences } from './components/Licences';
import { PianoRoll } from './components/PianoRoll';
import type { Selection } from './components/PianoRoll';
import { TrackList } from './components/TrackList';
import { decodeAudioFile, decodeStereoFile, TARGET_SAMPLE_RATE } from './lib/audio/decode';
import { encodeWav } from './lib/audio/wav';
import { downloadFile } from './lib/download';
import { applyEdits, newEdits, noteKey } from './lib/edits';
import type { StemEdits } from './lib/edits';
import { toMidi } from './lib/export/midi';
import { toCompressedMusicXml } from './lib/export/mxl';
import { toMusicXml } from './lib/export/musicxml';
import { keyName } from './lib/notation/key';
import { buildScore, detectDefaults } from './lib/pipeline';
import type { DetectedDefaults } from './lib/pipeline';
import { guessKind, looksLikeFullMix, prettyName } from './lib/stems';
import type { Stem } from './lib/stems';
import { isStereoMix, MAX_SPLIT_SECONDS } from './lib/separate/dsp';
import { Separator } from './lib/separate/client';
import { Transcriber } from './lib/transcribe/client';
import type { NoteSettings, PartKind, RawNote, RawPart, ScoreSettings } from './lib/types';

const DEFAULT_NOTE_SETTINGS: NoteSettings = {
  onsetThreshold: 0.5,
  frameThreshold: 0.3,
  minNoteLengthMs: 60,
  minPitch: 31,
  maxPitch: 96,
};

const DEFAULT_SCORE_SETTINGS: ScoreSettings = {
  bpm: 120,
  beatsPerBar: 4,
  beatUnit: 4,
  grid: 4,
  phaseSeconds: 0,
  keyFifths: 0,
  keyMode: 'major',
  splitPitch: 60,
  minVelocity: 0.06,
  forceGrandStaff: false,
};

interface Progress {
  value: number;
  stage: string;
}

export function App() {
  const [stems, setStems] = useState<Stem[]>([]);
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const [noteSettings, setNoteSettings] = useState<NoteSettings>(DEFAULT_NOTE_SETTINGS);
  const [scoreSettings, setScoreSettings] = useState<ScoreSettings>(DEFAULT_SCORE_SETTINGS);
  const [maxSeconds, setMaxSeconds] = useState(0);
  const [autoDetect, setAutoDetect] = useState(true);
  const [separateMix, setSeparateMix] = useState(true);
  const [detected, setDetected] = useState<DetectedDefaults | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [monitorKey, setMonitorKey] = useState<number | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [licencesOpen, setLicencesOpen] = useState(false);

  const transcriberRef = useRef<Transcriber | null>(null);
  const separatorRef = useRef<Separator | null>(null);
  const separateRef = useRef(separateMix);
  const stemsRef = useRef<Stem[]>([]);
  const settingsRef = useRef(scoreSettings);
  const noteSettingsRef = useRef(noteSettings);
  const autoDetectRef = useRef(autoDetect);
  const maxSecondsRef = useRef(maxSeconds);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const nextKey = useRef(1);
  const firstNoteSettings = useRef(true);

  useEffect(() => {
    stemsRef.current = stems;
  }, [stems]);
  useEffect(() => {
    settingsRef.current = scoreSettings;
  }, [scoreSettings]);
  useEffect(() => {
    noteSettingsRef.current = noteSettings;
  }, [noteSettings]);
  useEffect(() => {
    autoDetectRef.current = autoDetect;
  }, [autoDetect]);
  useEffect(() => {
    maxSecondsRef.current = maxSeconds;
  }, [maxSeconds]);
  useEffect(() => {
    separateRef.current = separateMix;
  }, [separateMix]);

  useEffect(
    () => () => {
      transcriberRef.current?.dispose();
      separatorRef.current?.dispose();
    },
    [],
  );

  function transcriber(): Transcriber {
    if (!transcriberRef.current) transcriberRef.current = new Transcriber();
    return transcriberRef.current;
  }

  function separator(): Separator {
    if (!separatorRef.current) separatorRef.current = new Separator();
    return separatorRef.current;
  }

  const updateStem = useCallback((key: number, patch: Partial<Stem>) => {
    setStems((prev) => prev.map((stem) => (stem.key === key ? { ...stem, ...patch } : stem)));
  }, []);

  // A fresh model run never replaces the user's piano-roll edits; it only
  // provides new detections for them to be replayed over.
  const applyModelNotes = useCallback((key: number, modelNotes: RawNote[]) => {
    setStems((prev) =>
      prev.map((stem) =>
        stem.key === key ? { ...stem, modelNotes, notes: applyEdits(modelNotes, stem.edits) } : stem,
      ),
    );
  }, []);

  const toRawPart = (stem: Stem): RawPart => ({
    id: `part-${stem.key}`,
    name: stem.name,
    kind: stem.kind,
    sourceName: stem.file.name,
    notes: stem.notes,
    durationSeconds: stem.duration,
  });

  async function transcribeOne(stem: Stem): Promise<Stem | null> {
    const key = stem.key;
    try {
      let samples = stem.samples;
      let duration = stem.duration;

      if (!samples) {
        updateStem(key, { status: 'decoding', error: undefined });
        setProgress((prev) => ({ ...prev, [key]: { value: 0, stage: 'decoding audio' } }));
        const decoded = await decodeAudioFile(stem.file);
        samples = decoded.samples;
        duration = decoded.duration;
      }

      const limit =
        maxSecondsRef.current > 0
          ? Math.min(samples.length, Math.floor(maxSecondsRef.current * TARGET_SAMPLE_RATE))
          : samples.length;
      const input = samples.slice(0, limit);

      updateStem(key, { status: 'running', duration });
      setProgress((prev) => ({ ...prev, [key]: { value: 0, stage: 'loading model' } }));

      const modelNotes = await transcriber().transcribe(key, input, noteSettingsRef.current, (value, stage) => {
        setProgress((prev) => ({ ...prev, [key]: { value, stage } }));
      });

      const notes = applyEdits(modelNotes, stem.edits);
      setStems((prev) =>
        prev.map((item) =>
          item.key === key
            ? { ...item, status: 'done', notes, modelNotes, duration, samples: undefined, error: undefined }
            : item,
        ),
      );
      setProgress((prev) => ({ ...prev, [key]: { value: 1, stage: 'done' } }));
      return { ...stem, status: 'done', notes, modelNotes, duration, samples: undefined };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateStem(key, { status: 'error', error: message, samples: undefined });
      return null;
    }
  }

  /** Split a full mix into vocals, bass and keys, or fall back to one part. */
  async function splitMix(source: Stem): Promise<Stem[]> {
    const key = source.key;
    try {
      updateStem(key, { status: 'decoding', error: undefined, hint: undefined });
      setProgress((prev) => ({ ...prev, [key]: { value: 0, stage: 'decoding stereo' } }));

      const stereo = await decodeStereoFile(source.file);
      const limit =
        maxSecondsRef.current > 0
          ? Math.min(stereo.left.length, Math.floor(maxSecondsRef.current * TARGET_SAMPLE_RATE))
          : stereo.left.length;
      const left = stereo.left.subarray(0, limit);
      const right = stereo.right.subarray(0, limit);
      const duration = limit / TARGET_SAMPLE_RATE;

      // Anything we cannot split keeps the whole mix as one part, with a hint
      // that says why. The stereo buffers are dropped with this local scope.
      const keepWhole = (hint: string): Stem[] => {
        const mono = new Float32Array(left.length);
        for (let i = 0; i < mono.length; i += 1) mono[i] = (left[i] + right[i]) * 0.5;
        updateStem(key, { status: 'idle', samples: mono, duration, hint });
        return [{ ...source, samples: mono, duration, hint }];
      };

      if (duration > MAX_SPLIT_SECONDS) {
        return keepWhole(
          `Longer than ${Math.round(MAX_SPLIT_SECONDS / 60)} minutes: splitting that much audio would not fit in memory, so this stays one part. Limit 'How much of the file to transcribe' to split it.`,
        );
      }

      if (!isStereoMix(left, right)) {
        return keepWhole('Mono file: splitting needs a stereo mix, so this stays one part.');
      }

      updateStem(key, { status: 'separating', duration });
      setProgress((prev) => ({ ...prev, [key]: { value: 0.02, stage: 'splitting the mix' } }));

      const result = await separator().separate(key, left, right, TARGET_SAMPLE_RATE, (value, stage) => {
        setProgress((prev) => ({ ...prev, [key]: { value, stage } }));
      });

      const base = source.name;
      const children: Stem[] = result.stems.map((part) => {
        const label = part.kind === 'vocals' ? 'Vocals' : part.kind === 'bass' ? 'Bass' : 'Keys';
        const wav = encodeWav(part.samples, TARGET_SAMPLE_RATE);
        const wavBuffer = new Uint8Array(wav.length);
        wavBuffer.set(wav);
        const slug = base.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'stem';
        return {
          key: nextKey.current++,
          file: new File([wavBuffer.buffer], `${slug}-${label.toLowerCase()}.wav`, { type: 'audio/wav' }),
          name: `${base} · ${label}`,
          group: source.group ?? base,
          kind: part.kind,
          active: true,
          status: 'idle',
          notes: [],
          modelNotes: [],
          edits: newEdits(),
          duration: result.duration,
          samples: part.samples,
        };
      });

      setStems((prev) => [...prev.filter((stem) => stem.key !== key), ...children]);
      setProgress((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return children;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateStem(key, { status: 'error', error: `Could not split the mix: ${message}` });
      return [];
    }
  }

  async function handleFiles(files: File[]): Promise<void> {
    const created: Stem[] = files.map((file, index) => ({
      key: nextKey.current++,
      file,
      name: prettyName(file.name),
      kind: guessKind(file.name, index, files.length),
      active: true,
      status: 'idle',
      notes: [],
      modelNotes: [],
      edits: newEdits(),
      duration: 0,
    }));

    setStems((prev) => [...prev, ...created]);

    const targets: Stem[] = [];
    for (const stem of created) {
      if (separateRef.current && looksLikeFullMix(stem.file.name)) targets.push(...(await splitMix(stem)));
      else targets.push(stem);
    }

    // Each part is an independent model run, so they go to the worker pool at
    // once instead of one after another.
    const results = await Promise.all(targets.map((target) => transcribeOne(target)));
    const finished = results.filter((item): item is Stem => item !== null);

    const known = stemsRef.current.filter(
      (stem) => stem.status === 'done' && !finished.some((item) => item.key === stem.key),
    );
    const all = [...known, ...finished];

    if (all.length > 0) {
      const defaults = detectDefaults(all.map(toRawPart), settingsRef.current.beatsPerBar);
      setDetected(defaults);
      if (autoDetectRef.current) {
        setScoreSettings((prev) => ({
          ...prev,
          bpm: defaults.bpm,
          phaseSeconds: defaults.phase,
          keyFifths: defaults.fifths,
          keyMode: defaults.mode,
        }));
      }
    }
  }

  // Sensitivity changes re-run only note extraction against cached model output.
  useEffect(() => {
    if (firstNoteSettings.current) {
      firstNoteSettings.current = false;
      return;
    }
    const done = stemsRef.current.filter((stem) => stem.status === 'done');
    if (done.length === 0) return;

    const timer = window.setTimeout(() => {
      for (const stem of done) {
        transcriber()
          .rethreshold(stem.key, noteSettings)
          .then((modelNotes) => applyModelNotes(stem.key, modelNotes))
          .catch(() => undefined);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [noteSettings, applyModelNotes]);

  const rawParts = useMemo(() => stems.filter((stem) => stem.active && stem.status === 'done').map(toRawPart), [stems]);

  const title = useMemo(() => {
    const first = stems.find((stem) => stem.active) ?? stems[0];
    return first ? first.group ?? first.name : 'Untitled transcription';
  }, [stems]);

  const built = useMemo(
    () => (rawParts.length > 0 ? buildScore(rawParts, scoreSettings, title) : null),
    [rawParts, scoreSettings, title],
  );

  const monitorStem = stems.find((stem) => stem.key === monitorKey) ?? stems[0] ?? null;
  const monitorFile = monitorStem?.file ?? null;

  useEffect(() => {
    if (!monitorFile) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(monitorFile);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [monitorFile]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const element = audioRef.current;
      if (element) setPlayhead(element.currentTime);
    }, 60);
    return () => window.clearInterval(timer);
  }, []);

  function togglePlay(): void {
    const element = audioRef.current;
    if (!element) return;
    if (element.paused) {
      void element
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      element.pause();
      setPlaying(false);
    }
  }

  function seek(seconds: number): void {
    const element = audioRef.current;
    if (!element) return;
    element.currentTime = Math.max(0, seconds);
    setPlayhead(element.currentTime);
  }

  const moveNote = useCallback((target: Selection, startBeats: number, pitch: number) => {
    const { bpm, phaseSeconds } = settingsRef.current;
    const seconds = Math.max(0, startBeats * (60 / bpm) + phaseSeconds);
    const clamped = Math.max(21, Math.min(108, pitch));
    setStems((prev) =>
      prev.map((stem) => {
        if (`part-${stem.key}` !== target.partId) return stem;
        const note = stem.notes.find((item) => item.id === target.noteId);
        if (!note) return stem;
        const key = note.sourceKey ?? noteKey(note);
        const edits: StemEdits = { ...stem.edits, moved: { ...stem.edits.moved, [key]: { start: seconds, pitch: clamped } } };
        return { ...stem, edits, notes: applyEdits(stem.modelNotes, edits) };
      }),
    );
  }, []);

  const deleteNote = useCallback((target: Selection) => {
    setStems((prev) =>
      prev.map((stem) => {
        if (`part-${stem.key}` !== target.partId) return stem;
        const note = stem.notes.find((item) => item.id === target.noteId);
        if (!note) return stem;
        const key = note.sourceKey ?? noteKey(note);
        const edits: StemEdits = { ...stem.edits, removed: [...stem.edits.removed, key] };
        return { ...stem, edits, notes: applyEdits(stem.modelNotes, edits) };
      }),
    );
  }, []);

  function detectNow(): void {
    const done = stemsRef.current.filter((stem) => stem.status === 'done');
    if (done.length === 0) return;
    const defaults = detectDefaults(done.map(toRawPart), settingsRef.current.beatsPerBar);
    setDetected(defaults);
    setScoreSettings((prev) => ({
      ...prev,
      bpm: defaults.bpm,
      phaseSeconds: defaults.phase,
      keyFifths: defaults.fifths,
      keyMode: defaults.mode,
    }));
    setAutoDetect(true);
  }

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'score';
  const noteCount = built ? built.display.length : 0;
  const barCount = built ? built.score.parts[0]?.measures.length ?? 0 : 0;

  function exportXml(): void {
    if (!built) return;
    downloadFile(`${slug}.musicxml`, toMusicXml(built.score), 'application/vnd.recordare.musicxml+xml');
  }

  function exportMxl(): void {
    if (!built) return;
    downloadFile(`${slug}.mxl`, toCompressedMusicXml(built.score), 'application/vnd.recordare.musicxml');
  }

  function exportMidi(): void {
    if (!built) return;
    downloadFile(`${slug}.mid`, toMidi(built.score), 'audio/midi');
  }

  const busy = stems.some(
    (stem) => stem.status === 'decoding' || stem.status === 'separating' || stem.status === 'running',
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden="true">
            ♪
          </span>
          <span className="brand-name">Scorewright</span>
          <span className="tag">audio → MusicXML 4.0</span>
        </div>
        <div className="actions">
          <button onClick={() => setLicencesOpen(true)} className="ghost" aria-haspopup="dialog">
            Licences
          </button>
          <button onClick={exportMidi} disabled={!built} className="ghost">
            .mid
          </button>
          <button onClick={exportMxl} disabled={!built} className="ghost">
            .mxl
          </button>
          <button onClick={exportXml} disabled={!built} className="primary">
            Export .musicxml
          </button>
        </div>
      </header>

      <div className="content">
        <aside className="sidebar">
          <Dropzone onFiles={(files) => void handleFiles(files)} busy={busy} />

          <TrackList
            stems={stems}
            progress={progress}
            monitorKey={monitorStem?.key ?? null}
            onMonitor={(key) => setMonitorKey(key)}
            onKind={(key, kind: PartKind) => updateStem(key, { kind })}
            onActive={(key, active) => updateStem(key, { active })}
            onRemove={(key) => {
              setStems((prev) => prev.filter((stem) => stem.key !== key));
              setSelection(null);
            }}
          />

          <Controls
            noteSettings={noteSettings}
            onNoteSettings={(patch) => setNoteSettings((prev) => ({ ...prev, ...patch }))}
            scoreSettings={scoreSettings}
            onScoreSettings={(patch) => setScoreSettings((prev) => ({ ...prev, ...patch }))}
            maxSeconds={maxSeconds}
            onMaxSeconds={setMaxSeconds}
            detected={detected}
            autoDetect={autoDetect}
            onAutoDetect={setAutoDetect}
            separateMix={separateMix}
            onSeparateMix={setSeparateMix}
            onDetect={detectNow}
            hasAudio={stems.some((stem) => stem.status === 'done')}
          />

          {stems.length > 0 ? (
            <button
              className="clear"
              onClick={() => {
                setStems([]);
                setSelection(null);
                setDetected(null);
                setProgress({});
              }}
            >
              Clear everything
            </button>
          ) : null}
        </aside>

        <main className="stage">
          {built ? (
            <>
              <div className="summary">
                <div className="summary-stat">
                  <span className="label">Tempo</span>
                  <span className="value">{Math.round(built.score.bpm)}</span>
                  <span className="unit">BPM</span>
                </div>
                <div className="summary-stat">
                  <span className="label">Key</span>
                  <span className="value key">{keyName(built.score.keyFifths, built.score.keyMode)}</span>
                </div>
                <div className="summary-stat">
                  <span className="label">Bars</span>
                  <span className="value">{barCount}</span>
                </div>
                <div className="summary-stat">
                  <span className="label">Notes</span>
                  <span className="value">{noteCount.toLocaleString()}</span>
                </div>
                <div className="summary-parts">
                  {built.score.parts.map((part) => (
                    <span key={part.id} className="part-chip">
                      <i style={{ background: '#7c8798' }} />
                      {part.name}
                      <b>{part.clef === 'grand' ? 'grand' : part.clef === 'bass' ? 'bass' : 'treble'}</b>
                    </span>
                  ))}
                </div>
              </div>

              <PianoRoll
                notes={built.display}
                bpm={built.score.bpm}
                beatsPerBar={built.score.beatsPerBar}
                phaseSeconds={scoreSettings.phaseSeconds}
                totalBeats={built.totalBeats}
                grid={scoreSettings.grid}
                selection={selection}
                onSelect={setSelection}
                onMove={moveNote}
                onDelete={deleteNote}
                playheadSeconds={playhead}
                onSeek={seek}
              />

              <div className="transport">
                <button className="play" onClick={togglePlay} disabled={!audioUrl}>
                  {playing ? '❚❚' : '▶'}
                </button>
                <span className="time">
                  {formatTime(playhead)} / {formatTime(monitorStem?.duration ?? 0)}
                </span>
                <span className="muted monitor">
                  monitoring {monitorStem ? monitorStem.name : '—'}
                </span>
                <span className="spacer" />
                <span className="muted">Everything runs locally. Import the exported file into MuseScore, Dorico or Sibelius.</span>
              </div>
            </>
          ) : (
            <div className="empty">
              <h1>Turn a recording into a score you can edit.</h1>
              <p>
                Drop a song or a set of separated stems. Scorewright listens for notes, works out the tempo and key,
                builds parts with real note values, and hands you MusicXML 4.0 you can open in any notation app.
              </p>
              <ol>
                <li>
                  <b>Add audio</b> — one full mix, which is split into vocals, bass and keys, or your own stems.
                </li>
                <li>
                  <b>Check the parts</b> — assign each stem to an instrument and fix notes in the piano roll.
                </li>
                <li>
                  <b>Export</b> — .musicxml, .mxl or .mid, then arrange in your notation tool.
                </li>
              </ol>
              <p className="caveat">
                Splitting works on stereo mixes: the centre, the low band and the rest become separate parts. Drums and
                lyrics are not transcribed yet.
              </p>
            </div>
          )}
        </main>
      </div>

      {licencesOpen ? <Licences onClose={() => setLicencesOpen(false)} /> : null}

      <audio
        ref={audioRef}
        src={audioUrl ?? undefined}
        onEnded={() => {
          setPlaying(false);
        }}
        hidden
      />
    </div>
  );
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
