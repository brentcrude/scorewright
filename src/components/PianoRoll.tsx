import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { DisplayNote } from '../lib/pipeline';

export interface Selection {
  partId: string;
  noteId: number;
}

interface Props {
  notes: DisplayNote[];
  bpm: number;
  beatsPerBar: number;
  phaseSeconds: number;
  totalBeats: number;
  grid: 2 | 4;
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  onMove: (selection: Selection, startBeats: number, pitch: number) => void;
  onDelete: (selection: Selection) => void;
  playheadSeconds: number;
  onSeek: (seconds: number) => void;
}

const GUTTER = 46;
const ROW = 10;
const TOP = 16;
const BOTTOM = 8;
const BLACK = [1, 3, 6, 8, 10];

interface DragState {
  selection: Selection;
  originX: number;
  originY: number;
  startBeats: number;
  pitch: number;
  deltaBeats: number;
  deltaPitch: number;
  moved: boolean;
}

export function PianoRoll(props: Props) {
  const { notes, totalBeats, beatsPerBar, grid, selection, playheadSeconds, phaseSeconds, bpm } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [viewport, setViewport] = useState({ width: 900, height: 380 });
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [pxPerBeat, setPxPerBeat] = useState(56);
  const [drag, setDrag] = useState<DragState | null>(null);

  const bounds = useMemo(() => {
    if (notes.length === 0) return { min: 48, max: 84 };
    let min = 127;
    let max = 0;
    for (const item of notes) {
      min = Math.min(min, item.note.pitch);
      max = Math.max(max, item.note.pitch);
    }
    return { min: Math.max(21, min - 2), max: Math.min(108, max + 2) };
  }, [notes]);

  const rows = bounds.max - bounds.min + 1;
  const contentWidth = Math.max(600, GUTTER + totalBeats * pxPerBeat + 48);
  const contentHeight = TOP + rows * ROW + BOTTOM;
  const step = 1 / grid;

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setViewport({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(viewport.width * dpr));
    canvas.height = Math.max(1, Math.round(viewport.height * dpr));
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, viewport.width, viewport.height);

    const x0 = scroll.x;
    const y0 = scroll.y;
    const beatToX = (beat: number) => GUTTER + beat * pxPerBeat - x0;
    const pitchToY = (pitch: number) => TOP + (bounds.max - pitch) * ROW - y0;

    // Row stripes
    for (let pitch = bounds.min; pitch <= bounds.max; pitch += 1) {
      const y = pitchToY(pitch);
      if (y < -ROW || y > viewport.height) continue;
      if (BLACK.includes(pitch % 12)) {
        context.fillStyle = 'rgba(255,255,255,0.022)';
        context.fillRect(0, y, viewport.width, ROW);
      }
    }

    const firstBeat = Math.max(0, Math.floor(x0 / pxPerBeat) - 1);
    const lastBeat = Math.ceil((x0 + viewport.width) / pxPerBeat) + 1;

    // Beat and bar lines
    for (let beat = firstBeat; beat <= lastBeat; beat += 1) {
      const x = beatToX(beat);
      if (x < GUTTER - 1 || x > viewport.width) continue;
      const isBar = Math.abs(beat % beatsPerBar) < 1e-6;
      context.fillStyle = isBar ? 'rgba(231,237,245,0.16)' : 'rgba(231,237,245,0.055)';
      context.fillRect(Math.round(x), 0, 1, viewport.height);
    }

    // Bar numbers
    context.font = '10px ui-monospace, monospace';
    context.fillStyle = 'rgba(135,146,162,0.85)';
    for (let bar = 0; bar * beatsPerBar <= totalBeats; bar += 1) {
      const x = beatToX(bar * beatsPerBar);
      if (x < GUTTER || x > viewport.width) continue;
      context.fillText(String(bar + 1), x + 4, 11);
    }

    // Pitch labels
    for (let pitch = bounds.min; pitch <= bounds.max; pitch += 1) {
      if (pitch % 12 !== 0) continue;
      const y = pitchToY(pitch);
      if (y < 0 || y > viewport.height - 2) continue;
      context.fillStyle = 'rgba(135,146,162,0.8)';
      context.fillRect(0, y + ROW - 1, GUTTER - 6, 1);
      context.fillText(`C${Math.floor(pitch / 12) - 1}`, 6, y + ROW - 1);
    }

    // Notes
    for (const item of notes) {
      const note = item.note;
      let start = note.start;
      let pitch = note.pitch;
      const isDragging = drag && drag.selection.partId === item.partId && drag.selection.noteId === note.id;
      if (isDragging) {
        start += drag.deltaBeats;
        pitch += drag.deltaPitch;
      }

      const x = beatToX(start);
      const width = Math.max(3, note.duration * pxPerBeat - 1);
      const y = pitchToY(pitch);
      if (x + width < GUTTER || x > viewport.width || y + ROW < 0 || y > viewport.height) continue;

      const selected = selection?.partId === item.partId && selection.noteId === note.id;
      context.globalAlpha = 0.45 + note.velocity * 0.5;
      context.fillStyle = item.color;
      context.beginPath();
      context.roundRect(x, y + 1, width, ROW - 2, 2);
      context.fill();
      context.globalAlpha = 1;

      if (selected || isDragging) {
        context.strokeStyle = '#ffffff';
        context.lineWidth = 1.2;
        context.beginPath();
        context.roundRect(x - 0.5, y + 0.5, width + 1, ROW - 1, 2);
        context.stroke();
      }
    }

    // Playhead
    if (Number.isFinite(playheadSeconds)) {
      const beat = (playheadSeconds - phaseSeconds) / (60 / bpm);
      const x = beatToX(beat);
      if (x >= GUTTER && x <= viewport.width) {
        context.fillStyle = '#f2c14e';
        context.fillRect(Math.round(x), 0, 1.5, viewport.height);
      }
    }

    // Gutter mask
    context.fillStyle = '#0c1016';
    context.fillRect(0, 0, GUTTER - 1, viewport.height);
    context.fillStyle = 'rgba(231,237,245,0.08)';
    context.fillRect(GUTTER - 1, 0, 1, viewport.height);
  }, [notes, viewport, scroll, pxPerBeat, bounds, beatsPerBar, totalBeats, playheadSeconds, phaseSeconds, bpm, selection, drag]);

  function toContent(event: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: event.clientX - rect.left + scroll.x,
      y: event.clientY - rect.top + scroll.y,
    };
  }

  function hitTest(x: number, y: number): DisplayNote | null {
    for (let index = notes.length - 1; index >= 0; index -= 1) {
      const item = notes[index];
      const noteX = GUTTER + item.note.start * pxPerBeat;
      const noteWidth = Math.max(3, item.note.duration * pxPerBeat - 1);
      const noteY = TOP + (bounds.max - item.note.pitch) * ROW;
      if (x >= noteX && x <= noteX + noteWidth && y >= noteY && y <= noteY + ROW) return item;
    }
    return null;
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>): void {
    const point = toContent(event);
    if (point.x < GUTTER) return;
    const hit = hitTest(point.x, point.y);
    if (!hit) {
      props.onSelect(null);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    props.onSelect({ partId: hit.partId, noteId: hit.note.id });
    setDrag({
      selection: { partId: hit.partId, noteId: hit.note.id },
      originX: point.x,
      originY: point.y,
      startBeats: hit.note.start,
      pitch: hit.note.pitch,
      deltaBeats: 0,
      deltaPitch: 0,
      moved: false,
    });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>): void {
    if (!drag) return;
    const point = toContent(event);
    const dx = point.x - drag.originX;
    const dy = point.y - drag.originY;
    const deltaBeats = Math.round(dx / pxPerBeat / step) * step;
    const deltaPitch = -Math.round(dy / ROW);
    if (deltaBeats !== drag.deltaBeats || deltaPitch !== drag.deltaPitch) {
      setDrag({ ...drag, deltaBeats, deltaPitch, moved: drag.moved || Math.abs(dx) > 2 || Math.abs(dy) > 2 });
    }
  }

  function handlePointerUp(): void {
    if (!drag) return;
    if (drag.moved && (drag.deltaBeats !== 0 || drag.deltaPitch !== 0)) {
      props.onMove(
        drag.selection,
        Math.max(0, drag.startBeats + drag.deltaBeats),
        Math.max(21, Math.min(108, drag.pitch + drag.deltaPitch)),
      );
    }
    setDrag(null);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLCanvasElement>): void {
    if (!selection) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      props.onDelete(selection);
      props.onSelect(null);
      return;
    }
    if (event.key === 'Escape') {
      props.onSelect(null);
      return;
    }
    const note = notes.find((item) => item.partId === selection.partId && item.note.id === selection.noteId);
    if (!note) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const shift = event.shiftKey ? 12 : 1;
      const direction = event.key === 'ArrowUp' ? 1 : -1;
      props.onMove(selection, note.note.start, Math.max(21, Math.min(108, note.note.pitch + direction * shift)));
    }
  }

  return (
    <div className="roll-wrap">
      <div className="roll-toolbar">
        <span className="muted">Piano roll · drag notes to fix them, select and press ↑ ↓ or Delete</span>
        <div className="zoom">
          <button className="icon-button" onClick={() => setPxPerBeat((value) => Math.max(16, value / 1.4))}>
            −
          </button>
          <span className="muted">{Math.round(pxPerBeat)} px/beat</span>
          <button className="icon-button" onClick={() => setPxPerBeat((value) => Math.min(220, value * 1.4))}>
            +
          </button>
        </div>
      </div>

      <div
        className="roll-scroll"
        ref={scrollRef}
        onScroll={(event) => {
          const target = event.currentTarget;
          setScroll({ x: target.scrollLeft, y: target.scrollTop });
        }}
      >
        <div className="roll-spacer" style={{ width: contentWidth, height: contentHeight }}>
          <canvas
            ref={canvasRef}
            className="roll-canvas"
            style={{ transform: `translate(${scroll.x}px, ${scroll.y}px)` }}
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeyDown}
            onDoubleClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const x = event.clientX - rect.left + scroll.x;
              if (x < GUTTER) return;
              const beat = (x - GUTTER) / pxPerBeat;
              props.onSeek(beat * (60 / bpm) + phaseSeconds);
            }}
          />
        </div>
      </div>
    </div>
  );
}
