import { writeFileSync, mkdirSync } from 'node:fs';

const rate = 22050;
const seconds = 6;
const samples = new Float32Array(rate * seconds);
const notes = [60, 64, 67, 72, 67, 64];

notes.forEach((pitch, index) => {
  const start = index * 1.0;
  const frequency = 440 * Math.pow(2, (pitch - 69) / 12);
  for (let t = 0; t < 1.0; t += 1 / rate) {
    const at = Math.floor((start + t) * rate);
    if (at >= samples.length) break;
    const envelope = Math.min(1, t * 40) * Math.exp(-2.6 * t);
    samples[at] +=
      0.32 * envelope * (Math.sin(2 * Math.PI * frequency * t) + 0.35 * Math.sin(4 * Math.PI * frequency * t));
  }
});

const bytes = Buffer.alloc(44 + samples.length * 2);
bytes.write('RIFF', 0);
bytes.writeUInt32LE(36 + samples.length * 2, 4);
bytes.write('WAVE', 8);
bytes.write('fmt ', 12);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(1, 22);
bytes.writeUInt32LE(rate, 24);
bytes.writeUInt32LE(rate * 2, 28);
bytes.writeUInt16LE(2, 32);
bytes.writeUInt16LE(16, 34);
bytes.write('data', 36);
bytes.writeUInt32LE(samples.length * 2, 40);

for (let i = 0; i < samples.length; i += 1) {
  const value = Math.max(-1, Math.min(1, samples[i]));
  bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
}

mkdirSync('out', { recursive: true });
writeFileSync('out/arpeggio.wav', bytes);
console.log('wrote out/arpeggio.wav', bytes.length, 'bytes');
