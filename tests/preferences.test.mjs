import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreferences, readPreferences, formatShortcut, shortcutFromEvent, shortcutAction } from '../renderer/preferences.mjs';

test('ExpressKeys map observable shortcuts to adjustable actions and survive a restart', () => {
  const defaults = createPreferences();
  assert.deepEqual(defaults.tablet.map(({action}) => action), ['undo', 'redo', 'size-down', 'size-up']);
  assert.equal(defaults.stylus[2], 'grab');
  assert.equal(defaults.stylus[1], 'constrain');
  assert.equal(defaults.smoothing, 0);
  assert.equal(defaults.pressure, true);
  assert.equal(shortcutAction(defaults, {key: '1', ctrlKey: true, altKey: true}), 'undo');

  defaults.tablet[0] = {shortcut: shortcutFromEvent({key: 'F13'}), action: 'toggle-eraser'};
  defaults.stylus[2] = 'undo';
  defaults.smoothing = 46;
  const restored = readPreferences(JSON.stringify(defaults));
  assert.equal(shortcutAction(restored, {key: 'F13'}), 'toggle-eraser');
  assert.equal(restored.stylus[2], 'undo');
  assert.equal(restored.smoothing, 46);
  assert.equal(formatShortcut(shortcutFromEvent({key: 'Z', metaKey: true, shiftKey: true})), 'Meta+Shift+Z');
  assert.equal(shortcutFromEvent({key: 'Control', ctrlKey: true}), null);
  assert.equal(readPreferences('{').smoothing, 0);
});

test('ink defaults to two pixels and Professional Graphite, and the eraser starts at forty pixels', () => {
  assert.equal(createPreferences().size, 2);
  assert.equal(createPreferences().color, '#222624');
  assert.equal(createPreferences().eraserSize, 40);
  const legacy = readPreferences(JSON.stringify({size: 4, eraserSize: 50, stylus: {1: 'click', 2: 'grab', 5: 'erase'}}));
  assert.equal(legacy.size, 2);
  assert.equal(legacy.eraserSize, 50);
  assert.equal(legacy.stylus[1], 'constrain');
  assert.equal(legacy.stylus[2], 'grab');
  assert.equal(readPreferences('{"size":40,"stylus":{"1":"undo"}}').size, 10);
  assert.equal(readPreferences('{"size":0}').size, 1);
  legacy.stylus[1] = 'click';
  legacy.size = 3;
  legacy.color = '#24252d';
  assert.equal(readPreferences(JSON.stringify(legacy)).stylus[1], 'click');
  assert.equal(readPreferences(JSON.stringify(legacy)).size, 3);
  assert.equal(readPreferences(JSON.stringify(legacy)).color, '#24252d');

  const releaseDefaults = readPreferences('{"version":2,"size":3,"eraserSize":24,"color":"#24252D"}');
  assert.equal(releaseDefaults.size, 2);
  assert.equal(releaseDefaults.color, '#222624');
  assert.equal(releaseDefaults.eraserSize, 40);
  const custom = readPreferences('{"version":2,"size":5,"color":"#123abc"}');
  assert.equal(custom.size, 5);
  assert.equal(custom.color, '#123abc');
});

test('the primary button defaults to shape constraint and keeps custom bindings on upgrade', () => {
  const preferences = createPreferences();
  assert.equal(preferences.stylus[1], 'constrain');
  assert.equal(readPreferences('{"version":1,"stylus":{"1":"pen"}}').stylus[1], 'constrain');
  assert.equal(readPreferences('{"version":1,"stylus":{"1":"undo"}}').stylus[1], 'undo');
  assert.equal(readPreferences('{"version":1,"stylus":{"1":"click"}}').stylus[1], 'click');
  preferences.stylus[1] = 'pen';
  assert.equal(readPreferences(JSON.stringify(preferences)).stylus[1], 'pen');
});
