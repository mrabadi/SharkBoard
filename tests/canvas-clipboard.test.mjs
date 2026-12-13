import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as canvasClipboard from '../desktop/canvas-clipboard.cjs';

const png = readFileSync(new URL('../assets/sharkboard.png', import.meta.url));
const dataURL = bytes => `data:image/png;base64,${bytes.toString('base64')}`;

test('copying the canvas decodes its PNG and puts an image on the system clipboard', async () => {
  const image = {isEmpty: () => false};
  let written;
  class ClipboardItem {
    constructor(items) { this.items = items; }
  }
  const clipboard = {async write(value) { written = value; }};
  const nativeImage = {
    createFromBuffer(buffer) {
      assert.deepEqual(buffer, png);
      return image;
    },
  };

  assert.equal(await canvasClipboard.writeCanvasToClipboard(dataURL(png), {nativeImage, clipboard, ClipboardItem}), undefined);
  assert.equal(written.length, 1);
  assert.deepEqual(Object.keys(written[0].items), ['image/png']);
  const blob = written[0].items['image/png'];
  assert.equal(blob.type, 'image/png');
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), png);
});

test('invalid or oversized clipboard payloads are rejected before native image decoding', () => {
  const oversized = Buffer.from(png);
  oversized.writeUInt32BE(100_000, 16);
  oversized.writeUInt32BE(100_000, 20);
  let decodes = 0;
  const options = {
    nativeImage: {createFromBuffer() { decodes++; return {isEmpty: () => false}; }},
    clipboard: {write() {}},
  };

  for (const invalid of [
    undefined, 'data:,', 'data:image/svg+xml;base64,PHN2Zz4=',
    'data:image/png;base64,', 'data:image/png;base64,a?==',
    dataURL(Buffer.from('pretending to be a PNG')), dataURL(png.subarray(0, 24)), dataURL(oversized),
  ]) {
    assert.throws(() => canvasClipboard.writeCanvasToClipboard(invalid, options), /canvas image|PNG/);
  }
  assert.equal(decodes, 0);
});

test('failed PNG decoding leaves existing clipboard content alone', () => {
  let lastWritten = 'previous clipboard item';
  const options = {
    nativeImage: {createFromBuffer: () => ({isEmpty: () => true})},
    clipboard: {write: image => { lastWritten = image; }},
  };
  assert.throws(() => canvasClipboard.writeCanvasToClipboard(dataURL(png), options), /canvas image/);
  assert.equal(lastWritten, 'previous clipboard item');
});
