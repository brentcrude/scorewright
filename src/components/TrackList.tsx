import { PART_KINDS } from '../lib/types';
import type { PartKind } from '../lib/types';
import { KIND_ORDER } from '../lib/stems';
import type { Stem } from '../lib/stems';

interface Props {
  stems: Stem[];
  progress: Record<number, { value: number; stage: string }>;
  monitorKey: number | null;
  onMonitor: (key: number) => void;
  onKind: (key: number, kind: PartKind) => void;
  onActive: (key: number, active: boolean) => void;
  onRemove: (key: number) => void;
}

export function TrackList({ stems, progress, monitorKey, onMonitor, onKind, onActive, onRemove }: Props) {
  if (stems.length === 0) return null;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Tracks {stems.length > 1 ? <span className="muted">· checking the box puts a stem in the score</span> : null}</h2>
      </div>

      <ul className="tracks">
        {stems.map((stem) => {
          const info = PART_KINDS[stem.kind];
          const working =
            stem.status === 'decoding' || stem.status === 'separating' || stem.status === 'running';
          const state = progress[stem.key];
          const value = state?.value ?? 0;
          return (
            <li key={stem.key} className={`track${stem.active ? '' : ' inactive'}`}>
              <div className="track-top">
                <label className="track-check" title="Include in score">
                  <input
                    type="checkbox"
                    checked={stem.active}
                    onChange={(event) => onActive(stem.key, event.target.checked)}
                  />
                </label>
                <span className="dot" style={{ background: info.color }} />
                <span className="track-name" title={stem.file.name}>
                  {stem.name}
                </span>
                <button
                  className={`icon-button${monitorKey === stem.key ? ' on' : ''}`}
                  title="Listen to this stem"
                  onClick={() => onMonitor(stem.key)}
                  disabled={stem.status !== 'done'}
                >
                  ▶
                </button>
                <button className="icon-button" title="Remove" onClick={() => onRemove(stem.key)}>
                  ✕
                </button>
              </div>

              <div className="track-bottom">
                <select
                  value={stem.kind}
                  onChange={(event) => onKind(stem.key, event.target.value as PartKind)}
                  disabled={working}
                >
                  {KIND_ORDER.map((kind) => (
                    <option key={kind} value={kind}>
                      {PART_KINDS[kind].label}
                    </option>
                  ))}
                </select>

                {stem.status === 'done' ? (
                  <span className="track-status">{stem.notes.length.toLocaleString()} notes</span>
                ) : stem.status === 'error' ? (
                  <span className="track-status error" title={stem.error}>
                    failed
                  </span>
                ) : (
                  <span className="track-status">
                    {stem.status === 'decoding'
                      ? 'decoding'
                      : stem.status === 'separating'
                        ? 'splitting'
                        : state?.stage || 'queued'}
                    {working ? ` ${Math.round(value * 100)}%` : ''}
                  </span>
                )}
              </div>

              {working ? (
                <div className="bar">
                  <div style={{ width: `${Math.max(2, value * 100)}%`, background: info.color }} />
                </div>
              ) : null}

              {stem.hint ? <p className="hint">{stem.hint}</p> : null}
              {stem.error ? <p className="track-error">{stem.error}</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
