import {createBoard} from './board.mjs';
import {createDrawing} from './drawing.mjs';
import {createDocument} from './document.mjs';
import {createPreferences, formatShortcut, PEN_SIZE, readPreferences, shortcutAction, shortcutFromEvent, stylusActions, tabletActions} from './preferences.mjs';

const $ = id => document.getElementById(id);
const canvas = $('board');
const settings = $('settings-dialog');
const help = $('help-dialog');
const clearDialog = $('clear-dialog');
const menuToggles = [...document.querySelectorAll('[data-menu-toggle]')];
const penCursor = Object.assign(document.createElement('div'), {className: 'pen-ui-cursor', hidden: true});
penCursor.setAttribute('aria-hidden', 'true');
document.body.append(penCursor);
const files = window.sharkboard;
const drawing = createDrawing();
const preferenceKey = 'sharkboard.preferences';
let preferences = readPreferences(localStorage.getItem(preferenceKey));
let {paper, mode} = createDocument();
let tool = 'pen';
let previousInkTool = 'pen';
let path;
let name = 'Untitled';
let saved = baseline();
let edited = false;
let busy = false;
let recording = null;
let recentVersion = 0;
let statusTimer;
let pendingOpen;
let penControl;
let activeMenu;
let menuToggle;

const board = createBoard(canvas, {
  drawing,
  getState: () => ({tool, paper, mode, ...preferences}),
  onChange: updateDocument,
  onView: ({zoom}) => { $('zoom-value').textContent = `${Math.round(zoom * 100)}%`; },
  getStylusAction: button => preferences.stylus[button],
  onAction: action => invokeAction(action),
});

function snapshot() {
  return createDocument({paper, mode, marks: drawing.marks});
}

function baseline() {
  return {paper, mode, marks: drawing.marks};
}

function updateDocument() {
  edited = paper !== saved.paper || mode !== saved.mode || drawing.marks !== saved.marks;
  $('document-name').textContent = name;
  $('document-name').title = path || name;
  $('dirty-indicator').hidden = !edited;
  $('undo').disabled = !drawing.canUndo;
  $('redo').disabled = !drawing.canRedo;
  $('clear-canvas').disabled = !drawing.marks.length;
  $('paper').value = paper;
  $('mode').value = mode;
  document.title = `${edited ? '● ' : ''}${name} · SharkBoard`;
  files.setEdited(edited);
}

function changePaper(next) {
  if (paper === next) return;
  paper = next;
  updateDocument();
  board.render();
}

function changeMode(next) {
  if (mode === next) return;
  board.cancelGesture();
  mode = next;
  updateDocument();
  board.resetView();
}

function activateDocument(document, source = {}) {
  board.cancelGesture();
  ({paper, mode} = document);
  drawing.reset(document.marks);
  path = source.path;
  name = (source.name || 'Untitled').replace(/\.sharkboard$/i, '');
  saved = baseline();
  updateDocument();
  if (source.path && mode === 'continuous' && drawing.marks.length) board.fit();
  else board.resetView();
}

function report(message) {
  clearTimeout(statusTimer);
  $('status').textContent = message;
  if (message) statusTimer = setTimeout(() => { $('status').textContent = ''; }, 5500);
}

async function fileOperation(callback) {
  if (busy) return;
  busy = true;
  dismissMenu();
  board.cancelGesture();
  try {
    await callback();
  } catch (error) {
    report(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
  } finally {
    busy = false;
    if (pendingOpen) handleRequestedOpen();
  }
}

function handleRequestedOpen() {
  if (busy || !pendingOpen) return;
  const requested = pendingOpen;
  pendingOpen = undefined;
  void fileOperation(() => open(() => files.openRequestedPath(requested)));
}

async function save(saveAs = false) {
  const document = snapshot();
  const written = baseline();
  const result = await files.save({document, path, saveAs});
  if (!result) return false;
  path = result.path;
  name = result.name.replace(/\.sharkboard$/i, '');
  saved = written;
  updateDocument();
  report('Board saved');
  return true;
}

async function canLeaveDocument() {
  if (!edited) return true;
  const choice = await files.confirmDiscard();
  if (choice === 'save') return await save() && !edited;
  return choice === 'discard';
}

async function open(read = files.open) {
  if (!await canLeaveDocument()) return;
  const result = await read();
  if (result) {
    activateDocument(result.document, result);
    report('Board opened');
  }
}

function savePreferences() {
  localStorage.setItem(preferenceKey, JSON.stringify(preferences));
}

function updateToolControls() {
  canvas.dataset.tool = tool;
  for (const button of document.querySelectorAll('button[data-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
  }
  let paletteColor = false;
  for (const button of document.querySelectorAll('[data-color]')) {
    const selected = button.dataset.color === preferences.color;
    paletteColor ||= selected;
    button.setAttribute('aria-pressed', String(selected));
  }
  const erasing = tool === 'eraser';
  const size = erasing ? preferences.eraserSize : preferences.size;
  $('size-section').hidden = tool === 'delete';
  $('color-picker').value = preferences.color;
  $('color-picker').closest('.custom-color').dataset.selected = String(!paletteColor);
  $('size-label').textContent = erasing ? 'Eraser size' : 'Stroke width';
  $('size-slider').min = erasing ? 4 : PEN_SIZE.min;
  $('size-slider').max = erasing ? 120 : PEN_SIZE.max;
  $('size-slider').value = size;
  $('size-value').textContent = `${size} px`;
  $('size-decrease').disabled = size <= Number($('size-slider').min);
  $('size-increase').disabled = size >= Number($('size-slider').max);
}

function selectTool(next) {
  if (tool === next) return;
  board.cancelGesture();
  tool = next;
  if (next !== 'hand' && next !== 'eraser' && next !== 'delete') previousInkTool = next;
  updateToolControls();
  board.render();
}

function changeSize(value) {
  const slider = $('size-slider');
  const size = Math.min(Number(slider.max), Math.max(Number(slider.min), value));
  preferences[tool === 'eraser' ? 'eraserSize' : 'size'] = size;
  savePreferences();
  updateToolControls();
  board.render();
}

function stepSize(direction) {
  if (tool === 'delete') return;
  const size = Number($('size-slider').value);
  changeSize(size + direction * (tool === 'eraser' ? 4 : 1));
}

function chooseColor(color) {
  preferences.color = color;
  if (tool === 'eraser' || tool === 'hand' || tool === 'delete') selectTool(previousInkTool);
  savePreferences();
  updateToolControls();
}

function updateSettings() {
  $('smoothing').value = preferences.smoothing;
  $('smoothing-value').textContent = preferences.smoothing ? `${preferences.smoothing}%` : 'Off';
  $('pressure').checked = preferences.pressure;
  $('pen-only').checked = preferences.penOnly;
  for (const row of document.querySelectorAll('[data-tablet-key]')) {
    const index = Number(row.dataset.tabletKey) - 1;
    const trigger = row.querySelector('.binding-trigger');
    trigger.textContent = index === recording ? 'Press button or key…' : formatShortcut(preferences.tablet[index].shortcut);
    trigger.setAttribute('aria-pressed', String(index === recording));
    row.querySelector('.binding-action').value = preferences.tablet[index].action;
  }
  for (const row of document.querySelectorAll('[data-stylus-button]')) {
    row.querySelector('.binding-action').value = preferences.stylus[row.dataset.stylusButton];
  }
}

function initSettings() {
  const dialog = settings;
  for (const [selector, actions, setAction] of [
    ['[data-tablet-key]', tabletActions, (row, value) => { preferences.tablet[Number(row.dataset.tabletKey) - 1].action = value; }],
    ['[data-stylus-button]', stylusActions, (row, value) => { preferences.stylus[row.dataset.stylusButton] = value; }],
  ]) {
    for (const row of document.querySelectorAll(selector)) {
      const select = row.querySelector('.binding-action');
      select.replaceChildren(...Object.entries(actions).map(([value, label]) => new Option(label, value)));
      select.addEventListener('change', () => { setAction(row, select.value); savePreferences(); });
    }
  }
  for (const row of document.querySelectorAll('[data-tablet-key]')) {
    row.querySelector('.binding-trigger').addEventListener('click', () => {
      const index = Number(row.dataset.tabletKey) - 1;
      recording = recording === index ? null : index;
      updateSettings();
    });
  }
  $('settings-toggle').addEventListener('click', () => openSettings());
  $('settings-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { recording = null; updateSettings(); });
  $('settings-reset').addEventListener('click', () => {
    const defaults = createPreferences();
    const {color, size, eraserSize} = preferences;
    preferences = {...defaults, color, size, eraserSize};
    recording = null;
    updateSettings();
    savePreferences();
  });
  $('smoothing').addEventListener('input', event => {
    preferences.smoothing = Number(event.target.value);
    savePreferences();
    updateSettings();
  });
  for (const [id, key] of [['pressure', 'pressure'], ['pen-only', 'penOnly']]) {
    $(id).addEventListener('change', event => { preferences[key] = event.target.checked; savePreferences(); });
  }
  updateSettings();
}

function openSettings(showTablet = false) {
  dismissMenu();
  if (!settings.open) settings.showModal();
  if (showTablet) settings.querySelector('.binding-trigger').focus();
}

function recordShortcut(event) {
  event.preventDefault();
  if (event.key !== 'Escape') {
    const shortcut = event.key === 'Backspace' ? null : shortcutFromEvent(event);
    if (!shortcut && event.key !== 'Backspace') return;
    if (shortcut) {
      const label = formatShortcut(shortcut);
      for (const [index, binding] of preferences.tablet.entries()) {
        if (index !== recording && formatShortcut(binding.shortcut) === label) binding.shortcut = null;
      }
    }
    preferences.tablet[recording].shortcut = shortcut;
    savePreferences();
  }
  recording = null;
  updateSettings();
}

function dismissMenu(restoreFocus = false) {
  if (!activeMenu) return;
  if (activeMenu.id === 'recent-menu') recentVersion++;
  activeMenu.hidden = true;
  menuToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) menuToggle.focus({preventScroll: true});
  activeMenu = null;
  menuToggle = null;
}

function menuItems() {
  return [...activeMenu.querySelectorAll('button:not(:disabled)')];
}

function showMenu(toggle, panel = $(toggle.getAttribute('aria-controls')), focusLast = false) {
  dismissMenu();
  menuToggle = toggle;
  activeMenu = panel;
  toggle.setAttribute('aria-expanded', 'true');
  for (const item of panel.querySelectorAll('[data-action]')) {
    const action = item.dataset.action;
    if (action === 'undo') item.disabled = !drawing.canUndo;
    if (action === 'redo') item.disabled = !drawing.canRedo;
    if (action === 'clear-ink') item.disabled = !drawing.marks.length;
    if (action === 'size-up' || action === 'size-down') item.disabled = tool === 'delete';
    if (action.startsWith('tool-')) item.setAttribute('aria-pressed', String(action === `tool-${tool}`));
    if (action.startsWith('paper-')) item.setAttribute('aria-pressed', String(action === `paper-${paper}`));
    if (action.startsWith('mode-')) item.setAttribute('aria-pressed', String(action === `mode-${mode}`));
    if (action === 'focus') item.setAttribute('aria-pressed', String(document.body.classList.contains('focus-mode')));
  }
  panel.hidden = false;
  menuItems().at(focusLast ? -1 : 0)?.focus({preventScroll: true});
}

function navigateMenu(event) {
  const key = event.key;
  if (key === 'Escape') { event.preventDefault(); dismissMenu(true); return true; }
  if (key === 'Tab') { dismissMenu(true); return true; }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(key)) return false;
  event.preventDefault();

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (activeMenu.id === 'recent-menu' && key === 'ArrowLeft') showMenu($('file-toggle'));
    else if (event.target.dataset.action === 'open-recent' && key === 'ArrowRight') void showRecent();
    else {
      const index = menuToggles.indexOf(menuToggle);
      const direction = key === 'ArrowLeft' ? -1 : 1;
      showMenu(menuToggles[(index + direction + menuToggles.length) % menuToggles.length]);
    }
    return true;
  }

  const items = menuItems();
  if (!items.length) return true;
  const index = items.indexOf(document.activeElement);
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : index < 0 ? (key === 'ArrowUp' ? items.length - 1 : 0)
      : (index + (key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
  items[next].focus();
  return true;
}

function hidePenCursor() {
  if (penCursor.hidden) return;
  penCursor.hidden = true;
  document.body.removeAttribute('data-pen-ui-cursor');
}

function movePenCursor(event) {
  if (event.pointerType !== 'pen' || event.target === canvas) {
    hidePenCursor();
    return;
  }
  const parent = event.target.closest('dialog[open]') || document.body;
  if (penCursor.parentElement !== parent) parent.append(penCursor);
  penCursor.style.left = `${event.clientX}px`;
  penCursor.style.top = `${event.clientY}px`;
  if (penCursor.hidden) {
    penCursor.hidden = false;
    document.body.setAttribute('data-pen-ui-cursor', '');
  }
}

async function showRecent() {
  const list = $('recent-list');
  const message = text => Object.assign(document.createElement('p'), {textContent: text});
  list.replaceChildren(message('Loading…'));
  showMenu($('file-toggle'), $('recent-menu'));
  const version = ++recentVersion;
  try {
    const recent = await files.listRecent();
    if (version !== recentVersion) return;
    list.replaceChildren(...recent.map(({path, name}) => {
      const button = Object.assign(document.createElement('button'), {type: 'button', textContent: name, title: path});
      button.addEventListener('click', () => void fileOperation(() => open(() => files.openRecent(path))));
      return button;
    }));
    if (!recent.length) list.append(message('No recent boards'));
    const clear = $('recent-menu').querySelector('[data-action="clear-recent"]');
    if (clear) clear.disabled = !recent.length;
  } catch (error) {
    if (version === recentVersion) list.replaceChildren(message('Recent boards are unavailable.'));
    report(error.message);
  }
}

function focusMode(active) {
  dismissMenu();
  document.body.classList.toggle('focus-mode', active);
  $('focus-toggle').setAttribute('aria-pressed', String(active));
  (active ? canvas : $('focus-toggle')).focus();
  board.render();
}

function showHelp(title, content) {
  $('help-title').textContent = title;
  $('help-content').replaceChildren(content);
  if (!help.open) help.showModal();
}

function showShortcuts() {
  const entries = [
    ['New, open, save', 'Ctrl+N / Ctrl+O / Ctrl+S'],
    ['Save as, export PDF', 'Ctrl+Shift+S / Ctrl+E'],
    ['Undo, redo', 'Ctrl+Z / Ctrl+Shift+Z'],
    ['Copy canvas view', 'Ctrl+Shift+C'],
    ['Pen, eraser, delete stroke, hand', 'P / E / D / H'],
    ['Line, arrow, rectangle, ellipse', 'L / A / R / O'],
    ['Constrain shape', 'Shift'],
    ['Decrease or increase size', '[ / ]'],
    ['Pan', 'Space + drag'],
    ['Zoom, fit canvas', '+ / − / 0'],
    ['Focus mode, full screen', 'Ctrl+Shift+F / F11'],
  ];
  const list = document.createElement('dl');
  for (const [action, keys] of entries) {
    const term = Object.assign(document.createElement('dt'), {textContent: action});
    const shortcut = Object.assign(document.createElement('kbd'), {textContent: keys});
    const definition = document.createElement('dd');
    definition.append(shortcut);
    list.append(term, definition);
  }
  showHelp('Keyboard shortcuts', list);
}

function showAbout() {
  void files.about().then(({version}) => {
    const detail = Object.assign(document.createElement('p'), {textContent: `SharkBoard ${version} · A pen-first whiteboard`});
    showHelp('About SharkBoard', detail);
  }).catch(error => report(error.message));
}

function confirmClear() {
  if (!drawing.marks.length || clearDialog.open) return;
  board.cancelGesture();
  clearDialog.returnValue = '';
  clearDialog.showModal();
}

function setFullscreenState(active) {
  $('view-menu').querySelector('[data-action="fullscreen"]').setAttribute('aria-pressed', String(active));
}

function invokeAction(action) {
  if (action.startsWith('tool-')) { selectTool(action.slice(5)); return; }
  if (action.startsWith('paper-')) { changePaper(action.slice(6)); return; }
  if (action.startsWith('mode-')) { changeMode(action.slice(5)); return; }
  switch (action) {
    case 'undo': drawing.undo(); updateDocument(); board.render(); break;
    case 'redo': drawing.redo(); updateDocument(); board.render(); break;
    case 'copy-view': void fileOperation(async () => {
      await new Promise(requestAnimationFrame);
      await files.copyCanvas(canvas.toDataURL('image/png'));
      report('Canvas copied');
    }); break;
    case 'clear-ink': confirmClear(); break;
    case 'pen': selectTool('pen'); break;
    case 'size-down': stepSize(-1); break;
    case 'size-up': stepSize(1); break;
    case 'toggle-eraser': selectTool(tool === 'eraser' ? previousInkTool : 'eraser'); break;
    case 'toggle-delete': selectTool(tool === 'delete' ? previousInkTool : 'delete'); break;
    case 'toggle-hand': selectTool(tool === 'hand' ? previousInkTool : 'hand'); break;
    case 'zoom-in': board.zoomBy(1.2); break;
    case 'zoom-out': board.zoomBy(1 / 1.2); break;
    case 'actual-size': board.resetZoom(); break;
    case 'reset-view': board.resetView(); break;
    case 'fit': board.fit(); break;
    case 'focus': focusMode(!document.body.classList.contains('focus-mode')); break;
    case 'fullscreen': void files.toggleFullscreen().then(setFullscreenState).catch(error => report(error.message)); break;
    case 'custom-color': $('color-picker').showPicker(); break;
    case 'settings': openSettings(); break;
    case 'wacom-help': openSettings(true); break;
    case 'shortcuts': showShortcuts(); break;
    case 'about': showAbout(); break;
    case 'new': void fileOperation(async () => { if (await canLeaveDocument()) { activateDocument(createDocument()); report(''); } }); break;
    case 'open': void fileOperation(() => open()); break;
    case 'save': void fileOperation(() => save()); break;
    case 'save-as': void fileOperation(() => save(true)); break;
    case 'close-window': void fileOperation(async () => { if (await canLeaveDocument()) files.close(); }); break;
    case 'open-recent': void showRecent(); break;
    case 'close-recent':
      showMenu($('file-toggle'));
      $('file-menu').querySelector('[data-action="open-recent"]').focus();
      break;
    case 'clear-recent': void files.clearRecent().then(showRecent).catch(error => report(error.message)); break;
    case 'export-pdf': void fileOperation(async () => {
      const result = await files.exportPDF({document: snapshot(), suggestedName: name});
      if (result) report('PDF exported');
    }); break;
  }
}

for (const button of document.querySelectorAll('button[data-tool]')) {
  button.addEventListener('click', () => selectTool(button.dataset.tool));
}
for (const button of document.querySelectorAll('[data-color]')) {
  button.addEventListener('click', () => chooseColor(button.dataset.color));
}
for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => {
    if (!['open-recent', 'close-recent', 'clear-recent'].includes(button.dataset.action)) dismissMenu(true);
    invokeAction(button.dataset.action);
  });
}
for (const action of ['undo', 'redo', 'size-decrease', 'size-increase', 'zoom-in', 'zoom-out', 'fit']) {
  const mapped = {'size-decrease': 'size-down', 'size-increase': 'size-up'}[action] || action;
  $(action).addEventListener('click', () => invokeAction(mapped));
}
for (const toggle of menuToggles) {
  toggle.addEventListener('click', () => {
    if (menuToggle === toggle) dismissMenu(true);
    else showMenu(toggle);
  });
  toggle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    showMenu(toggle, undefined, event.key === 'ArrowUp');
  });
}
document.addEventListener('pointerdown', event => {
  movePenCursor(event);
  if (!event.target.closest('[data-menu-toggle], [data-menu-panel]')) dismissMenu();
  if (event.pointerType !== 'pen' || event.target === canvas) return;
  const action = preferences.stylus[event.button];
  if (action === 'pen' && !event.target.closest('dialog[open]')) {
    event.preventDefault();
    invokeAction(action);
    return;
  }
  if (action !== 'click') return;
  const target = event.target.closest('button, select, input[type="color"], input[type="checkbox"]');
  if (!target || target.disabled) return;
  event.preventDefault();
  penControl = {target, pointerId: event.pointerId, button: event.button};
});
document.addEventListener('pointerup', event => {
  if (!penControl || event.pointerId !== penControl.pointerId || event.button !== penControl.button) return;
  const {target} = penControl;
  penControl = undefined;
  if (!target.contains(event.target)) return;
  event.preventDefault();
  target.focus({preventScroll: true});
  if (target.matches('select, input[type="color"]') && target.showPicker && navigator.userActivation.isActive) target.showPicker();
  else target.click();
});
document.addEventListener('pointercancel', event => {
  if (penControl?.pointerId === event.pointerId) penControl = undefined;
  if (event.pointerType === 'pen') hidePenCursor();
});
document.addEventListener('pointermove', movePenCursor);
document.documentElement.addEventListener('pointerleave', hidePenCursor);
for (const dialog of [settings, help, clearDialog]) dialog.addEventListener('close', hidePenCursor);
$('help-close').addEventListener('click', () => help.close());
clearDialog.addEventListener('close', () => {
  if (clearDialog.returnValue !== 'clear' || !drawing.clear()) return;
  updateDocument();
  board.render();
  report('Canvas cleared');
});
$('color-picker').addEventListener('input', event => chooseColor(event.target.value));
$('size-slider').addEventListener('input', event => changeSize(Number(event.target.value)));
$('paper').addEventListener('change', event => changePaper(event.target.value));
$('mode').addEventListener('change', event => changeMode(event.target.value));
$('reset-view').addEventListener('click', () => board.resetView());
$('zoom-value').addEventListener('click', () => board.resetZoom());
$('focus-toggle').addEventListener('click', () => focusMode(true));
$('focus-exit').addEventListener('click', () => focusMode(false));

document.addEventListener('keydown', event => {
  if (event.defaultPrevented) return;
  if (recording !== null) { recordShortcut(event); return; }
  if (document.querySelector('dialog[open]') || event.isComposing) return;
  if (event.key === 'Shift') { board.setConstrainModifier(true); return; }
  if (activeMenu && navigateMenu(event)) return;
  if (event.key === 'Escape') {
    if (document.body.classList.contains('focus-mode')) focusMode(false);
    else board.cancelGesture();
    return;
  }
  const binding = shortcutAction(preferences, event);
  const key = event.key.toLowerCase();
  const command = event.metaKey || event.ctrlKey;
  if (event.target.matches?.('input, select, textarea, [contenteditable]') &&
      !command && !event.altKey && !(binding && /^f\d+$/.test(key))) return;
  let action = binding;
  if (!action && command && !event.altKey) {
    action = {z: event.shiftKey ? 'redo' : 'undo', y: 'redo', s: event.shiftKey ? 'save-as' : 'save',
      o: 'open', n: 'new', e: 'export-pdf', w: 'close-window', '0': 'fit'}[key];
    if (key === 'c' && event.shiftKey) action = 'copy-view';
    if (key === 'f' && event.shiftKey) action = 'focus';
  }
  if (!action && !command && !event.altKey) {
    action = {'[': 'size-down', ']': 'size-up', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'fit',
      f11: 'fullscreen', '?': 'shortcuts'}[key];
    const nextTool = {p: 'pen', l: 'line', a: 'arrow', r: 'rectangle', o: 'ellipse', e: 'eraser', d: 'delete', h: 'hand'}[key];
    if (nextTool) { event.preventDefault(); selectTool(nextTool); return; }
    if (key === ' ' && !event.target.closest?.('button, a')) {
      event.preventDefault();
      board.setGrabModifier(true);
      return;
    }
  }
  if (action) {
    event.preventDefault();
    if (!event.repeat || ['size-down', 'size-up', 'zoom-in', 'zoom-out'].includes(action)) {
      dismissMenu();
      invokeAction(action);
    }
  }
});
document.addEventListener('keyup', event => {
  if (event.key === ' ') board.setGrabModifier(false);
  if (event.key === 'Shift') board.setConstrainModifier(false);
});
window.addEventListener('blur', () => {
  penControl = undefined;
  hidePenCursor();
  board.setGrabModifier(false);
  board.setConstrainModifier(false);
});

initSettings();
updateToolControls();
updateDocument();
board.resetView();
files.onOpenRequested(path => { pendingOpen = path; handleRequestedOpen(); });
files.onCloseRequested(() => invokeAction('close-window'));
files.onFullscreenChanged(setFullscreenState);
files.ready();
