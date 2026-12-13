import assert from 'node:assert/strict';
import test from 'node:test';

test('the ink picker exposes all 62 FrogSketch Professional colors and five stroke shortcuts', async () => {
  const {professionalPalette, quickColors} = await import('../renderer/palette.mjs');
  assert.deepEqual(quickColors, [
    ['Graphite', '#222624'], ['Red', '#994a55'], ['Green', '#2f6b57'],
    ['Blue', '#356078'], ['Yellow', '#b38b30'],
  ]);
  assert.deepEqual(professionalPalette.map(({name, colors}) => [name, colors.join(' ')]), [
    ['Neutrals', '#222624 #fafaf7'],
    ['Gray', '#f0f1f0 #d6d9d7 #b6bcb9 #8b9490 #414a47'],
    ['Brown', '#f2eae5 #decac0 #c6aa9c #a68776 #6f5747'],
    ['Cyan', '#e3eff2 #c2dce1 #94bcc5 #62969f #397582'],
    ['Blue', '#e4edf1 #c8dce5 #9fbecd #6d97ac #356078'],
    ['Violet', '#ece7f0 #d8cbe0 #bca9c8 #9179a3 #66507a'],
    ['Grape', '#f1e7ee #e2ccdd #c5a0bd #9d7695 #784f70'],
    ['Pink', '#f4e7ee #e9cee0 #d5a5c0 #bf789e #a3557c'],
    ['Green', '#e6f0ec #cce0d7 #a5c9b8 #77a28b #2f6b57'],
    ['Teal', '#e1f0ed #c3ddd7 #98c0b6 #68978c #386e68'],
    ['Yellow', '#faf2dc #f2dfad #e6c97a #d0a84f #b38b30'],
    ['Orange', '#f8ebe2 #f0d3bf #e4ac88 #c97f52 #a95f2b'],
    ['Red', '#f7e9eb #edcfd3 #deadb4 #be7984 #994a55'],
  ]);
  assert.equal(new Set(professionalPalette.flatMap(({colors}) => colors)).size, 62);
});
