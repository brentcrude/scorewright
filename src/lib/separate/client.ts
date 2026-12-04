import type { SeparateRequest, SeparateResponse, SeparatedStem } from './protocol';

export interface Separation {
  duration: number;
  stems: SeparatedStem[];
}

interface Pending {
  resolve: (value: Separation) => void;
  reject: (error: Error) => void;
  onProgress?: (value: number, stage: string) => void;
}

export class Separator {
  private worker: Worker;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<SeparateResponse>) => {
      const message = event.data;
      const entry = this.pending.get(message.id);
      if (!entry) return;

      if (message.type === 'progress') {
        entry.onProgress?.(message.value, message.stage);
        return;
      }

      this.pending.delete(message.id);
      if (message.type === 'stems') entry.resolve({ duration: message.duration, stems: message.stems });
      else entry.reject(new Error(message.message));
    };
  }

  separate(
    id: number,
    left: Float32Array,
    right: Float32Array,
    sampleRate: number,
    onProgress?: (value: number, stage: string) => void,
  ): Promise<Separation> {
    return new Promise<Separation>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      const request: SeparateRequest = { type: 'separate', id, left, right, sampleRate };
      this.worker.postMessage(request, [left.buffer, right.buffer]);
    });
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
