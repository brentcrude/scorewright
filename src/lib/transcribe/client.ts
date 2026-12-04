import type { NoteSettings, RawNote } from '../types';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface Pending {
  resolve: (notes: RawNote[]) => void;
  reject: (error: Error) => void;
  onProgress?: (value: number, stage: string) => void;
}

interface Slot {
  worker: Worker;
  /** Id of the transcription running on this worker, or null when it is free. */
  busy: number | null;
}

interface Job {
  id: number;
  samples: Float32Array;
  settings: NoteSettings;
}

/**
 * Inference is CPU-bound and a separated mix gives three parts at once, so a
 * single worker would run them one after another. One worker per core (up to
 * three) lets the stems share the CPU instead of queueing.
 */
function poolSize(): number {
  const cores = typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4;
  if (cores <= 1) return 1;
  // Leave a core for the interface, and never spin up more workers than there
  // are parts to analyse in practice.
  return Math.min(3, cores - 1);
}

export class Transcriber {
  private slots: Slot[] = [];
  private pending = new Map<number, Pending>();
  private queue: Job[] = [];
  /** Worker that holds the cached analysis for an id; rethreshold must go there. */
  private owner = new Map<number, number>();

  constructor() {
    for (let index = 0; index < poolSize(); index += 1) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.receive(index, event.data);
      this.slots.push({ worker, busy: null });
    }
  }

  private receive(index: number, message: WorkerResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;

    if (message.type === 'progress') {
      entry.onProgress?.(message.value, message.stage);
      return;
    }

    this.pending.delete(message.id);
    const slot = this.slots[index];
    if (slot.busy === message.id) {
      slot.busy = null;
      if (message.type === 'notes') this.owner.set(message.id, index);
    }

    if (message.type === 'notes') entry.resolve(message.notes);
    else entry.reject(new Error(message.message));
    this.pump();
  }

  /** Hand queued transcriptions to every free worker. */
  private pump(): void {
    for (let index = 0; index < this.slots.length && this.queue.length > 0; index += 1) {
      const slot = this.slots[index];
      if (slot.busy !== null) continue;
      const job = this.queue.shift();
      if (!job) break;
      slot.busy = job.id;
      const request: WorkerRequest = {
        type: 'transcribe',
        id: job.id,
        samples: job.samples,
        settings: job.settings,
      };
      slot.worker.postMessage(request, [job.samples.buffer]);
    }
  }

  transcribe(
    id: number,
    samples: Float32Array,
    settings: NoteSettings,
    onProgress?: (value: number, stage: string) => void,
  ): Promise<RawNote[]> {
    return new Promise<RawNote[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.queue.push({ id, samples, settings });
      this.pump();
    });
  }

  rethreshold(id: number, settings: NoteSettings): Promise<RawNote[]> {
    return new Promise<RawNote[]>((resolve, reject) => {
      const index = this.owner.get(id);
      if (index === undefined) {
        reject(new Error('This part was analysed before; reload the audio to change sensitivity.'));
        return;
      }
      this.pending.set(id, { resolve, reject });
      const request: WorkerRequest = { type: 'thresholds', id, settings };
      // A busy worker runs this after the transcription it is on, which is fine:
      // it only re-reads the cached analysis.
      this.slots[index].worker.postMessage(request);
    });
  }

  cancel(id: number): void {
    const queued = this.queue.findIndex((job) => job.id === id);
    if (queued >= 0) {
      this.queue.splice(queued, 1);
      const entry = this.pending.get(id);
      this.pending.delete(id);
      entry?.reject(new Error('cancelled'));
      return;
    }

    const running = this.slots.findIndex((slot) => slot.busy === id);
    const target = running >= 0 ? running : this.owner.get(id);
    if (target === undefined) return;
    const request: WorkerRequest = { type: 'cancel', id };
    this.slots[target].worker.postMessage(request);
  }

  dispose(): void {
    for (const slot of this.slots) slot.worker.terminate();
    this.slots = [];
    this.pending.clear();
    this.queue = [];
    this.owner.clear();
  }
}
