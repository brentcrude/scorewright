import licenceText from '../../LICENSE?raw';
import noticeText from '../../NOTICE?raw';

export interface ComponentLicence {
  name: string;
  version: string;
  holder: string;
  licence: string;
  url: string;
  note: string;
}

export const COMPONENTS: ComponentLicence[] = [
  {
    name: 'Basic Pitch',
    version: '1.0.1',
    holder: 'Spotify AB',
    licence: 'Apache-2.0',
    url: 'https://github.com/spotify/basic-pitch',
    note: 'Inference code and the note-detection model weights in public/model, redistributed unmodified.',
  },
  {
    name: 'TensorFlow.js',
    version: '3.21.0',
    holder: 'Google LLC',
    licence: 'Apache-2.0',
    url: 'https://github.com/tensorflow/tfjs',
    note: 'Runs the model on the CPU in a Web Worker.',
  },
  {
    name: 'React',
    version: '18.3.1',
    holder: 'Facebook, Inc. and its affiliates',
    licence: 'MIT',
    url: 'https://react.dev',
    note: 'React and React DOM render the interface.',
  },
];

const MIT_TEXT = `MIT License

Copyright (c) Facebook, Inc. and its affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export interface LicenceText {
  id: string;
  title: string;
  body: string;
}

export const LICENCE_TEXTS: LicenceText[] = [
  { id: 'apache-2.0', title: 'Apache License 2.0', body: licenceText },
  { id: 'mit', title: 'MIT License', body: MIT_TEXT },
];

export const NOTICE_TEXT = noticeText;
