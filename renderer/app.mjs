import {createBoard} from './board.mjs';
import {createDrawing} from './drawing.mjs';
import {createDocument} from './document.mjs';
import {createPreferences, formatShortcut, readPreferences, shortcutAction, shortcutFromEvent, stylusActions, tabletActions} from './preferences.mjs';

const $ = id => document.getElementById(id);
const canvas = $('board');
const settings = $('settings-dialog');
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
  $('paper').value = paper;
  $('mode').value = mode;
  document.title = `${edited ? '● ' : ''}${name} · SharkBoard`;
  files.setEdited(edited);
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
  closeFileMenu();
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
  $('color-picker').value = preferences.color;
  $('color-picker').closest('.custom-color').dataset.selected = String(!paletteColor);
  $('size-label').textContent = erasing ? 'Eraser size' : 'Stroke width';
  $('size-slider').min = erasing ? 4 : 1;
  $('size-slider').max = erasing ? 120 : 40;
  $('size-slider').value = size;
  $('size-value').textContent = `${size} px`;
  $('size-decrease').disabled = size <= Number($('size-slider').min);
  $('size-increase').disabled = size >= Number($('size-slider').max);
}

function selectTool(next) {
  if (tool === next) return;
  board.cancelGesture();
  tool = next;
  if (next !== 'hand' && next !== 'eraser') previousInkTool = next;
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
  const size = Number($('size-slider').value);
  changeSize(size + direction * (tool === 'eraser' ? 4 : 1));
}

function chooseColor(color) {
  preferences.color = color;
  if (tool === 'eraser' || tool === 'hand') selectTool(previousInkTool);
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
  $('settings-toggle').addEventListener('click', () => { closeFileMenu(); dialog.showModal(); });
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

function closeFileMenu() {
  $('file-menu').hidden = true;
  $('recent-menu').hidden = true;
  $('file-toggle').setAttribute('aria-expanded', 'false');
  recentVersion++;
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
  const parent = settings.open ? settings : document.body;
  if (penCursor.parentElement !== parent) parent.append(penCursor);
  penCursor.style.left = `${event.clientX}px`;
  penCursor.style.top = `${event.clientY}px`;
  if (penCursor.hidden) {
    penCursor.hidden = false;
    document.body.setAttribute('data-pen-ui-cursor', '');
  }
}

async function showRecent() {
  const version = ++recentVersion;
  const list = $('recent-list');
  $('recent-menu').hidden = false;
  const message = text => Object.assign(document.createElement('p'), {textContent: text});
  list.replaceChildren(message('Loading…'));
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
  closeFileMenu();
  document.body.classList.toggle('focus-mode', active);
  $('focus-toggle').setAttribute('aria-pressed', String(active));
  (active ? canvas : $('focus-toggle')).focus();
  board.render();
}

function invokeAction(action) {
  switch (action) {
    case 'undo': drawing.undo(); updateDocument(); board.render(); break;
    case 'redo': drawing.redo(); updateDocument(); board.render(); break;
    case 'size-down': stepSize(-1); break;
    case 'size-up': stepSize(1); break;
    case 'toggle-eraser': selectTool(tool === 'eraser' ? previousInkTool : 'eraser'); break;
    case 'toggle-hand': selectTool(tool === 'hand' ? previousInkTool : 'hand'); break;
    case 'zoom-in': board.zoomBy(1.2); break;
    case 'zoom-out': board.zoomBy(1 / 1.2); break;
    case 'fit': board.fit(); break;
    case 'new': void fileOperation(async () => { if (await canLeaveDocument()) { activateDocument(createDocument()); report(''); } }); break;
    case 'open': void fileOperation(() => open()); break;
    case 'save': void fileOperation(() => save()); break;
    case 'save-as': void fileOperation(() => save(true)); break;
    case 'open-recent': void showRecent(); break;
    case 'close-recent': $('recent-menu').hidden = true; recentVersion++; break;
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
  button.addEventListener('click', () => invokeAction(button.dataset.action));
}
for (const action of ['undo', 'redo', 'size-decrease', 'size-increase', 'zoom-in', 'zoom-out', 'fit']) {
  const mapped = {'size-decrease': 'size-down', 'size-increase': 'size-up'}[action] || action;
  $(action).addEventListener('click', () => invokeAction(mapped));
}
$('file-toggle').addEventListener('click', () => {
  if (!$('file-menu').hidden) closeFileMenu();
  else {
    $('file-menu').hidden = false;
    $('file-toggle').setAttribute('aria-expanded', 'true');
  }
});
document.addEventListener('pointerdown', event => {
  movePenCursor(event);
  if (!event.target.closest('#file-toggle, #file-menu, #recent-menu')) closeFileMenu();
  if (event.pointerType !== 'pen' || event.target === canvas || preferences.stylus[event.button] !== 'click') return;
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
settings.addEventListener('close', hidePenCursor);
$('color-picker').addEventListener('input', event => chooseColor(event.target.value));
$('size-slider').addEventListener('input', event => changeSize(Number(event.target.value)));
$('paper').addEventListener('change', event => { paper = event.target.value; updateDocument(); board.render(); });
$('mode').addEventListener('change', event => {
  board.cancelGesture();
  mode = event.target.value;
  updateDocument();
  board.resetView();
});
$('reset-view').addEventListener('click', () => board.resetView());
$('zoom-value').addEventListener('click', () => board.resetZoom());
$('focus-toggle').addEventListener('click', () => focusMode(true));
$('focus-exit').addEventListener('click', () => focusMode(false));

document.addEventListener('keydown', event => {
  if (recording !== null) { recordShortcut(event); return; }
  if ($('settings-dialog').open || event.isComposing) return;
  if (event.key === 'Escape') {
    if (!$('file-menu').hidden) { closeFileMenu(); $('file-toggle').focus(); }
    else if (document.body.classList.contains('focus-mode')) focusMode(false);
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
    action = {z: event.shiftKey ? 'redo' : 'undo', y: 'redo', s: event.shiftKey ? 'save-as' : 'save', o: 'open', n: 'new', e: 'export-pdf'}[key];
    if (key === 'f' && event.shiftKey) {
      event.preventDefault();
      focusMode(!document.body.classList.contains('focus-mode'));
      return;
    }
  }
  if (!action && !command && !event.altKey) {
    action = {'[': 'size-down', ']': 'size-up', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', '0': 'fit'}[key];
    const nextTool = {p: 'pen', l: 'line', a: 'arrow', r: 'rectangle', o: 'ellipse', e: 'eraser', h: 'hand'}[key];
    if (nextTool) { event.preventDefault(); selectTool(nextTool); return; }
    if (key === ' ' && !event.target.closest?.('button, a')) {
      event.preventDefault();
      board.setGrabModifier(true);
      return;
    }
  }
  if (action) {
    event.preventDefault();
    if (!event.repeat || ['size-down', 'size-up', 'zoom-in', 'zoom-out'].includes(action)) invokeAction(action);
  }
});
document.addEventListener('keyup', event => { if (event.key === ' ') board.setGrabModifier(false); });
window.addEventListener('blur', () => { penControl = undefined; hidePenCursor(); board.setGrabModifier(false); });

initSettings();
updateToolControls();
updateDocument();
board.resetView();
files.onOpenRequested(path => { pendingOpen = path; handleRequestedOpen(); });
files.onCloseRequested(() => void fileOperation(async () => { if (await canLeaveDocument()) files.close(); }));
files.ready();
