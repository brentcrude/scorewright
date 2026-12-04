import type { Score } from '../types';
import { toMusicXml } from './musicxml';
import { createZip } from './zip';

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>
`;

/** Compressed MusicXML (.mxl), the MusicXML 4.0 package form. */
export function toCompressedMusicXml(score: Score): Uint8Array {
  const encoder = new TextEncoder();
  return createZip([
    { path: 'META-INF/container.xml', data: encoder.encode(CONTAINER) },
    { path: 'score.musicxml', data: encoder.encode(toMusicXml(score)) },
  ]);
}
