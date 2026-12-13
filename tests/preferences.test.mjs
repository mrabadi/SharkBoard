import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreferences, readPreferences, formatShortcut, shortcutFromEvent, shortcutAction } from '../renderer/preferences.mjs';

test('ExpressKeys map observable shortcuts to adjustable actions and survive a restart', () => {
  const defaults = createPreferences();
  assert.deepEqual(defaults.tablet.map(({action}) => action), ['undo', 'redo', 'size-down', 'size-up']);
  assert.equal(defaults.stylus[2], 'grab');
  assert.equal(defaults.stylus[1], 'click');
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
