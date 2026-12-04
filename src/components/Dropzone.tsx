import { useRef, useState } from 'react';
import { isAudioFile } from '../lib/stems';

interface Props {
  onFiles: (files: File[]) => void;
  busy: boolean;
}

export function Dropzone({ onFiles, busy }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function accept(list: FileList | null): void {
    if (!list) return;
    const files = Array.from(list).filter(isAudioFile);
    if (files.length > 0) onFiles(files);
  }

  return (
    <div
      className={`dropzone${dragging ? ' dragging' : ''}${busy ? ' busy' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        accept(event.dataTransfer.files);
      }}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click();
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
        multiple
        hidden
        onChange={(event) => {
          accept(event.target.files);
          event.target.value = '';
        }}
      />
      <span className="dropzone-icon" aria-hidden="true">
        ⤓
      </span>
      <strong>Drop audio here</strong>
      <span className="muted">
        A full song, or separated stems (vocals, bass, keys…). MP3, WAV, FLAC, M4A. Nothing leaves your browser.
      </span>
    </div>
  );
}
