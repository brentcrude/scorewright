import { separateMix } from './dsp';
import type { SeparateRequest, SeparateResponse } from './protocol';

declare const self: {
  onmessage: ((event: MessageEvent<SeparateRequest>) => void) | null;
  postMessage: (message: SeparateResponse, transfer?: Transferable[]) => void;
};

self.onmessage = (event: MessageEvent<SeparateRequest>) => {
  const { id, left, right, sampleRate } = event.data;

  try {
    const result = separateMix(left, right, sampleRate, (value, stage) => {
      self.postMessage({ type: 'progress', id, value, stage });
    });

    const stems = [
      { kind: 'vocals' as const, samples: result.vocals },
      { kind: 'bass' as const, samples: result.bass },
      { kind: 'keys' as const, samples: result.keys },
    ];

    self.postMessage(
      { type: 'stems', id, duration: result.vocals.length / sampleRate, stems },
      [result.vocals.buffer, result.bass.buffer, result.keys.buffer],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: 'error', id, message });
  }
};
