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

test('pen width defaults to three and older preferences adopt the safe pen defaults', () => {
  assert.equal(createPreferences().size, 3);
  const legacy = readPreferences(JSON.stringify({size: 4, eraserSize: 50, stylus: {1: 'click', 2: 'grab', 5: 'erase'}}));
  assert.equal(legacy.size, 3);
  assert.equal(legacy.eraserSize, 50);
  assert.equal(legacy.stylus[1], 'constrain');
  assert.equal(legacy.stylus[2], 'grab');
  assert.equal(readPreferences('{"size":40,"stylus":{"1":"undo"}}').size, 10);
  assert.equal(readPreferences('{"size":0}').size, 1);
  legacy.stylus[1] = 'click';
  legacy.size = 4;
  assert.equal(readPreferences(JSON.stringify(legacy)).stylus[1], 'click');
  assert.equal(readPreferences(JSON.stringify(legacy)).size, 4);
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
