export const tabletActions = {
  undo: 'Undo', redo: 'Redo', 'size-down': 'Decrease size', 'size-up': 'Increase size',
  'toggle-eraser': 'Toggle eraser', 'toggle-delete': 'Toggle delete', 'toggle-hand': 'Toggle hand', 'zoom-in': 'Zoom in',
  'zoom-out': 'Zoom out', fit: 'Fit drawing', save: 'Save', none: 'None',
};

export const stylusActions = {
  constrain: 'Constrain shape', grab: 'Hold to grab', pen: 'Return to pen', click: 'Primary click',
  erase: 'Hold to erase', delete: 'Hold to delete strokes', ...tabletActions,
};
export const PEN_SIZE = {min: 1, max: 10, default: 2};

const modifierKeys = ['Control', 'Alt', 'Meta', 'Shift', 'AltGraph', 'Fn', 'OS'];

export function createPreferences() {
  return {
    version: 3, color: '#222624', size: PEN_SIZE.default, eraserSize: 40, smoothing: 0, pressure: true, penOnly: false,
    tablet: ['undo', 'redo', 'size-down', 'size-up'].map((action, index) => ({
      shortcut: {key: String(index + 1), ctrl: true, alt: true, meta: false, shift: false}, action,
    })),
    stylus: {2: 'grab', 1: 'constrain', 5: 'erase'},
  };
}

export function shortcutFromEvent(event) {
  if (typeof event.key !== 'string' || !event.key || modifierKeys.includes(event.key) || event.key === 'Unidentified') return null;
  // Shift+digits produce punctuation in KeyboardEvent.key. Keep the physical digit for modifier shortcuts.
  const code = event.code || '';
  const modified = event.ctrlKey || event.altKey || event.metaKey;
  const key = modified && /^Digit[0-9]$/.test(code) ? code.at(-1) : event.key.toLowerCase();
  return {key, ctrl: Boolean(event.ctrlKey), alt: Boolean(event.altKey), meta: Boolean(event.metaKey), shift: Boolean(event.shiftKey)};
}

export function formatShortcut(shortcut) {
  if (!shortcut) return 'Unassigned';
  const {ctrl, alt, meta, shift, key} = shortcut;
  const names = {' ': 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→'};
  const label = names[key] || key[0].toUpperCase() + key.slice(1);
  return [ctrl && 'Ctrl', alt && 'Alt', meta && 'Meta', shift && 'Shift', label].filter(Boolean).join('+');
}

export function shortcutAction(preferences, event) {
  const shortcut = shortcutFromEvent(event);
  if (!shortcut) return undefined;
  return preferences.tablet.find(({shortcut: binding}) => binding &&
    ['key', 'ctrl', 'alt', 'meta', 'shift'].every(part => binding[part] === shortcut[part]))?.action;
}

export function readPreferences(text) {
  const defaults = createPreferences();
  let saved;
  try { saved = JSON.parse(text); } catch { return defaults; }
  if (!saved || typeof saved !== 'object') return defaults;
  const legacy = saved.version === undefined;
  const oldInkDefaults = legacy || saved.version === 1 || saved.version === 2;
  const previousSizes = {size: legacy ? 4 : 3, eraserSize: 24};
  for (const [name, min, max] of [['size', PEN_SIZE.min, PEN_SIZE.max], ['eraserSize', 4, 120], ['smoothing', 0, 100]]) {
    const value = saved[name];
    if (oldInkDefaults && value === previousSizes[name]) continue;
    if (Number.isFinite(value)) defaults[name] = Math.round(Math.min(max, Math.max(min, value)));
  }
  if (typeof saved.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color)) {
    const color = saved.color.toLowerCase();
    if (!oldInkDefaults || color !== '#24252d') defaults.color = color;
  }
  for (const flag of ['pressure', 'penOnly']) {
    if (typeof saved[flag] === 'boolean') defaults[flag] = saved[flag];
  }
  defaults.tablet = defaults.tablet.map((binding, index) => {
    const savedBinding = saved.tablet?.[index];
    if (!savedBinding || !Object.hasOwn(tabletActions, savedBinding.action)) return binding;
    if (savedBinding.shortcut === null) return {action: savedBinding.action, shortcut: null};
    const {key, ctrl, alt, meta, shift} = savedBinding.shortcut || {};
    const shortcut = shortcutFromEvent({key, ctrlKey: ctrl, altKey: alt, metaKey: meta, shiftKey: shift});
    return shortcut ? {action: savedBinding.action, shortcut} : binding;
  });
  for (const button of Object.keys(defaults.stylus)) {
    const action = saved.stylus?.[button];
    const oldPrimaryDefault = legacy ? action === 'click' : saved.version === 1 && action === 'pen';
    if (button === '1' && oldPrimaryDefault) continue;
    if (Object.hasOwn(stylusActions, action)) defaults.stylus[button] = action;
  }
  return defaults;
}
