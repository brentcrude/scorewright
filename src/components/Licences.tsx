import { useEffect } from 'react';
import { COMPONENTS, LICENCE_TEXTS, NOTICE_TEXT } from '../lib/licenses';

interface Props {
  onClose: () => void;
}

export function Licences({ onClose }: Props) {
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="licences-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="licences-title">Open-source licences</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close" autoFocus>
            ✕
          </button>
        </div>

        <p className="muted modal-intro">
          Scorewright is built on these projects. Their full licence texts and attribution notices are reproduced
          below, and also ship as LICENSE and NOTICE with the source.
        </p>

        <ul className="licence-list">
          {COMPONENTS.map((component) => (
            <li key={component.name}>
              <div className="licence-name">
                {component.name} <span className="muted">{component.version}</span>
                <span className="licence-tag">{component.licence}</span>
              </div>
              <div className="licence-meta">
                © {component.holder} ·{' '}
                <a href={component.url} target="_blank" rel="noreferrer">
                  {component.url.replace('https://', '')}
                </a>
              </div>
              <p className="licence-note">{component.note}</p>
            </li>
          ))}
        </ul>

        <h3>Licence texts</h3>
        {LICENCE_TEXTS.map((text) => (
          <details key={text.id} className="licence-text">
            <summary>{text.title}</summary>
            <pre>{text.body}</pre>
          </details>
        ))}

        <h3>Attribution notices</h3>
        <details className="licence-text">
          <summary>NOTICE</summary>
          <pre>{NOTICE_TEXT}</pre>
        </details>

        <p className="muted modal-foot">
          Scorewright's own code is licensed under Apache-2.0. Nothing here grants rights to the Spotify or
          TensorFlow names or logos beyond attribution.
        </p>
      </div>
    </div>
  );
}
