import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {after, before, test} from 'node:test';
import {_electron as electron} from 'playwright';

const project = fileURLToPath(new URL('..', import.meta.url));
let app;
let page;
let profile;
const errors = [];

before(async () => {
  profile = await mkdtemp(join(tmpdir(), 'sharkboard-e2e-'));
  app = await electron.launch({
    executablePath: process.env.SHARKBOARD_ELECTRON_PATH || undefined,
    args: [project, `--user-data-dir=${profile}`],
    env: {...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'},
  });
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => document.title === 'Untitled · SharkBoard', undefined, {timeout: 4000});
  await app.evaluate(async ({BrowserWindow}) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window.isVisible()) await new Promise(resolve => window.once('show', resolve));
  });
});

after(async () => {
  if (app) await app.evaluate(({app}) => app.exit(0)).catch(() => {});
  if (app) await app.close().catch(() => {});
  if (profile) await rm(profile, {recursive: true, force: true});
});

async function draw(x = 180, y = 160) {
  const box = await page.locator('#board').boundingBox();
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.down();
  await page.mouse.move(box.x + x + 120, box.y + y + 60, {steps: 10});
  await page.mouse.up();
}

async function stubDialogs(files = {}) {
  await app.evaluate(({dialog}, {board, pdf, open, decision = 1}) => {
    dialog.showSaveDialog = async (_window, {title}) => {
      const filePath = title === 'Export PDF' ? pdf : board;
      return {canceled: !filePath, filePath};
    };
    dialog.showOpenDialog = async () => ({canceled: !open, filePaths: open ? [open] : []});
    dialog.showMessageBox = async () => ({response: decision});
  }, files);
}

async function fileMenu(action) {
  await page.locator('#file-toggle').click();
  await page.locator(`#file-menu [data-action="${action}"]`).click();
}

test('starts on blank continuous paper and accepts ink with tablet-style undo and redo', async () => {
  assert.equal(await page.locator('#paper').inputValue(), 'blank');
  assert.equal(await page.locator('#mode').inputValue(), 'continuous');
  assert.deepEqual(await page.locator('#size-slider').evaluate(slider => [slider.min, slider.max, slider.value]), ['1', '10', '2']);
  await page.locator('button[data-tool="line"]').click();
  assert.equal(await page.locator('#size-slider').inputValue(), '2');
  await page.locator('button[data-tool="pen"]').click();
  assert.equal(await page.locator('#undo').isDisabled(), true);
  await page.locator('#board').hover({position: {x: 180, y: 160}});
  await draw();
  await page.waitForFunction(() => !document.querySelector('#undo').disabled, undefined, {timeout: 3000});
  assert.equal(await page.locator('#undo').isEnabled(), true);
  await page.keyboard.press('Control+Alt+1');
  assert.equal(await page.locator('#undo').isDisabled(), true);
  await page.keyboard.press('Control+Alt+2');
  assert.equal(await page.locator('#undo').isEnabled(), true);
  assert.equal(await page.locator('#redo').isDisabled(), true);
  assert.deepEqual(errors, []);
});

test('saves from a focused paper control and the toolbar, exports PDF, and reopens recent boards', async () => {
  const path = join(profile, 'Workshop.sharkboard');
  const pdf = join(profile, 'Workshop.pdf');
  await stubDialogs({board: path, pdf, open: path});
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#undo').disabled);
  await draw();
  await page.locator('#paper').selectOption('dots');
  await page.locator('#paper').focus();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Workshop', undefined, {timeout: 3500});
  assert.equal(await page.locator('#dirty-indicator').isHidden(), true);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(saved.paper, 'dots');
  assert.equal(saved.marks[0].tool, 'pen');

  await draw(420, 270);
  assert.equal(await page.locator('#dirty-indicator').isVisible(), true);
  const saveButton = page.locator('.top-actions').getByRole('button', {name: 'Save', exact: true});
  await saveButton.click({timeout: 2500});
  await page.waitForFunction(() => document.querySelector('#dirty-indicator').hidden);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).marks.length, 2);

  await page.locator('.export-button').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'PDF exported');
  assert.match(await readFile(pdf, 'latin1'), /^%PDF-1\./);

  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#paper').value === 'blank');
  await fileMenu('open-recent');
  await page.locator('#recent-list').getByRole('button', {name: 'Workshop.sharkboard'}).click();
  await page.waitForFunction(() => document.querySelector('#paper').value === 'dots');
  assert.equal(await page.locator('#undo').isDisabled(), true);

  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#paper').value === 'blank');
  await fileMenu('open');
  await page.waitForFunction(() => document.querySelector('#paper').value === 'dots');
  await draw(500, 300);
  await stubDialogs({decision: 2});
  await fileMenu('new');
  assert.equal(await page.locator('#document-name').textContent(), 'Workshop');
  assert.equal(await page.locator('#dirty-indicator').isVisible(), true);
  assert.deepEqual(errors, []);
});

test('opens a board passed by the file manager', async () => {
  const path = join(profile, 'From files.sharkboard');
  await writeFile(path, JSON.stringify({format: 'sharkboard', version: 1, paper: 'lines', mode: 'fixed', marks: []}));
  const freshProfile = await mkdtemp(join(tmpdir(), 'sharkboard-file-launch-'));
  const launched = await electron.launch({
    executablePath: process.env.SHARKBOARD_ELECTRON_PATH || undefined,
    args: [project, path, `--user-data-dir=${freshProfile}`],
  });
  try {
    const window = await launched.firstWindow();
    await window.waitForFunction(() => document.querySelector('#document-name').textContent === 'From files', undefined, {timeout: 4000});
    assert.equal(await window.locator('#paper').inputValue(), 'lines');
    assert.equal(await window.locator('#mode').inputValue(), 'fixed');
  } finally {
    await launched.close();
    await rm(freshProfile, {recursive: true, force: true});
  }
});

test('pen events keep pressure, remap a side button, and draw colored shapes', async () => {
  const path = join(profile, 'Pen session.sharkboard');
  await stubDialogs({board: path});
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Untitled');
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator('#board').boundingBox();
  async function pen(type, a, b, button, buttons, force = 0) {
    await cdp.send('Input.dispatchMouseEvent', {
      type, x: box.x + a, y: box.y + b, pointerType: 'pen', button, buttons, force, clickCount: 1,
    });
  }
  try {
    await page.locator('#settings-toggle').click();
    assert.equal(await page.locator('#smoothing-value').textContent(), 'Off');
    await page.locator('#pen-only').check();
    await page.locator('#settings-close').click();
    await draw();
    assert.equal(await page.locator('#undo').isDisabled(), true);

    await pen('mousePressed', 200, 160, 'right', 2);
    assert.equal(await page.locator('#board').getAttribute('data-grabbing'), 'true');
    assert.equal(await page.locator('canvas[data-board-pointer]').getAttribute('data-kind'), 'closed-hand');
    await pen('mouseMoved', 245, 180, 'none', 2);
    await pen('mouseReleased', 245, 180, 'right', 0);
    await pen('mousePressed', 245, 180, 'left', 1, 0.25);
    await pen('mouseReleased', 245, 180, 'left', 0);
    assert.equal(await page.locator('#undo').isDisabled(), true);
    await page.locator('#reset-view').click();

    await pen('mousePressed', 200, 160, 'middle', 4);
    await pen('mouseMoved', 260, 190, 'none', 4);
    await pen('mouseReleased', 260, 190, 'middle', 0);
    assert.equal(await page.locator('button[data-tool="pen"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#undo').isDisabled(), true);

    await pen('mousePressed', 200, 170, 'left', 1, 0.2);
    await pen('mouseMoved', 240, 175, 'none', 1, 0.9);
    await pen('mouseReleased', 255, 180, 'left', 0);
    assert.equal(await page.locator('#undo').isEnabled(), true);

    await page.locator('#settings-toggle').click();
    await page.locator('[data-stylus-button="2"] select').selectOption('undo');
    await page.locator('[data-stylus-button="1"] select').selectOption('click');
    await page.locator('[data-tablet-key="2"] .binding-trigger').click();
    await page.keyboard.press('F8');
    await page.locator('#settings-close').click();
    await pen('mousePressed', 200, 170, 'right', 2);
    await pen('mouseReleased', 200, 170, 'right', 0);
    assert.equal(await page.locator('#undo').isDisabled(), true);
    await page.keyboard.press('F8');
    assert.equal(await page.locator('#undo').isEnabled(), true);

    const blue = await page.locator('[data-color="#356078"]').boundingBox();
    await pen('mousePressed', blue.x + blue.width / 2 - box.x, blue.y + blue.height / 2 - box.y, 'middle', 4);
    await pen('mouseReleased', blue.x + blue.width / 2 - box.x, blue.y + blue.height / 2 - box.y, 'middle', 0);
    assert.equal(await page.locator('[data-color="#356078"]').getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', {name: 'Rectangle', exact: true}).click();
    await pen('mousePressed', 280, 140, 'left', 1, 0.4);
    await pen('mouseMoved', 360, 230, 'none', 1, 0.9);
    await pen('mouseReleased', 360, 230, 'left', 0);
    await fileMenu('save-as');
    await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Pen session');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(saved.marks.map(mark => mark.tool), ['pen', 'rectangle']);
    assert.equal(saved.marks[1].color, '#356078');
    assert.ok(saved.marks[0].points.some(point => point.pressure > 0.8));
    assert.ok(saved.marks[0].points.some(point => point.pressure < 0.3));

    await page.getByRole('button', {name: 'Eraser', exact: true}).click();
    assert.equal(await page.locator('#size-slider').inputValue(), '40');
    await page.locator('#size-increase').click();
    assert.equal(await page.locator('#size-slider').inputValue(), '44');
    await page.getByRole('button', {name: 'Delete stroke', exact: true}).click();
    assert.equal(await page.locator('#size-section').isHidden(), true);
    await pen('mousePressed', 240, 175, 'left', 1, 0.5);
    await pen('mouseReleased', 240, 175, 'left', 0);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => document.querySelector('#dirty-indicator').hidden);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).marks.map(mark => mark.tool), ['rectangle']);

    await page.locator('#focus-toggle').click();
    assert.equal(await page.locator('.tools-panel').isHidden(), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.tools-panel').isVisible(), true);
    assert.deepEqual(errors, []);
  } finally {
    await cdp.detach();
  }
});

test('opens visible ink even when a continuous board starts far from the origin', async () => {
  const path = join(profile, 'Far down.sharkboard');
  await writeFile(path, JSON.stringify({
    format: 'sharkboard', version: 1, paper: 'blank', mode: 'continuous',
    marks: [{tool: 'line', color: '#365fbc', size: 12, points: [{x: 100, y: 8000}, {x: 400, y: 8150}]}],
  }));
  await stubDialogs({open: path});
  await fileMenu('open');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Far down');
  assert.equal(await page.locator('#board').evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset] === 54 && data[offset + 1] === 95 && data[offset + 2] === 188) return true;
    }
    return false;
  }), true);
});

test('canceling the native close prompt keeps unsaved changes in the window', async () => {
  await page.locator('#paper').selectOption('grid');
  assert.equal(await page.locator('#dirty-indicator').isVisible(), true);
  await app.evaluate(({dialog, BrowserWindow}) => {
    globalThis.sharkboardClosePrompts = 0;
    dialog.showMessageBox = async () => {
      globalThis.sharkboardClosePrompts++;
      return {response: 2};
    };
    BrowserWindow.getAllWindows()[0].close();
  });
  await page.waitForFunction(() => document.querySelector('#dirty-indicator').hidden === false);
  const prompts = await app.evaluate(() => globalThis.sharkboardClosePrompts);
  assert.equal(prompts, 1);
  assert.equal(await page.locator('#paper').inputValue(), 'grid');
});

test('a hovering pen shows its position on the board and over controls without creating ink', async () => {
  const cdp = await page.context().newCDPSession(page);
  const tool = page.getByRole('button', {name: 'Rectangle', exact: true});
  const board = page.locator('#board');
  const boardBox = await board.boundingBox();
  const boardPointer = page.locator('canvas[data-board-pointer]');
  const control = await tool.boundingBox();
  const x = Math.round(control.x + control.width / 2);
  const y = Math.round(control.y + control.height / 2);
  const selected = await tool.getAttribute('aria-pressed');
  try {
    const undoDisabled = await page.locator('#undo').isDisabled();
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', pointerType: 'pen', x: boardBox.x + 160, y: boardBox.y + 140,
    });
    assert.equal(await boardPointer.isVisible(), true);
    assert.equal(await board.evaluate(canvas => getComputedStyle(canvas).cursor), 'none');
    assert.equal(await boardPointer.evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.some((value, index) => index % 4 === 3 && value === 255);
    }), true);
    assert.equal(await page.locator('#undo').isDisabled(), undoDisabled);

    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', pointerType: 'pen', x, y});
    assert.equal(await boardPointer.isHidden(), true);
    const marker = page.locator('.pen-ui-cursor');
    assert.equal(await marker.isVisible(), true);
    const rect = await marker.boundingBox();
    assert.equal(Math.round(rect.x + rect.width / 2), x);
    assert.equal(Math.round(rect.y + rect.height / 2), y);
    assert.equal(await tool.getAttribute('aria-pressed'), selected);
    await page.mouse.move(x - 1, y - 1);
    assert.equal(await marker.isHidden(), true);
  } finally {
    await cdp.detach();
  }
});

test('Edit clears ink in one undo step and restores focus when dismissed by keyboard', async () => {
  await stubDialogs();
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#paper').value === 'blank');
  await page.locator('#settings-toggle').click();
  await page.locator('#pen-only').uncheck();
  await page.locator('#settings-close').click();
  await page.locator('button[data-tool="pen"]').click();
  await page.locator('#board').hover({position: {x: 180, y: 160}});
  await draw();
  await page.waitForFunction(() => !document.querySelector('#undo').disabled, undefined, {timeout: 3000});

  const edit = page.locator('[aria-controls="edit-menu"]');
  const menu = page.locator('#edit-menu');
  await edit.focus({timeout: 2500});
  await page.keyboard.press('ArrowDown');
  assert.equal(await menu.isVisible(), true);
  assert.equal(await menu.locator('[data-action="undo"]').evaluate(button => button === document.activeElement), true);
  await page.keyboard.press('Escape');
  assert.equal(await menu.isHidden(), true);
  assert.equal(await edit.evaluate(button => button === document.activeElement), true);

  await edit.click();
  await menu.locator('[data-action="clear-ink"]').click();
  await page.locator('#clear-confirm').click();
  await edit.click();
  assert.equal(await menu.locator('[data-action="clear-ink"]').isDisabled(), true);
  await menu.locator('[data-action="undo"]').click();
  await edit.click();
  assert.equal(await menu.locator('[data-action="clear-ink"]').isEnabled(), true);
  await page.keyboard.press('Escape');
});

test('Edit copies the visible board into the native image clipboard', async () => {
  const expected = await page.locator('#board').evaluate(canvas => canvas.toDataURL('image/png'));
  await app.evaluate(({clipboard}) => clipboard.clear());
  await page.locator('[aria-controls="edit-menu"]').click();
  await page.locator('#edit-menu [data-action="copy-view"]').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Canvas copied', undefined, {timeout: 3000});
  assert.equal(await app.evaluate(async ({clipboard, nativeImage}, expected) => {
    const duplicate = nativeImage.createFromDataURL(expected);
    const [item] = await clipboard.read();
    const png = await item.getType('image/png');
    const written = nativeImage.createFromBuffer(Buffer.from(await png.arrayBuffer()));
    return !written.isEmpty() && duplicate.getBitmap().equals(written.getBitmap());
  }, expected), true);
});

test('View and Tools menus control the same paper, canvas mode, and tools as the floating controls', async () => {
  await page.locator('#view-toggle').click();
  await page.locator('#view-menu [data-action="paper-dots"]').click();
  assert.equal(await page.locator('#paper').inputValue(), 'dots');
  await page.locator('#view-toggle').click();
  assert.equal(await page.locator('#view-menu [data-action="paper-dots"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#view-menu [data-action="mode-fixed"]').click();
  assert.equal(await page.locator('#mode').inputValue(), 'fixed');

  await page.locator('#tools-toggle').click();
  await page.locator('#tools-menu [data-action="tool-eraser"]').click();
  assert.equal(await page.locator('button[data-tool="eraser"]').getAttribute('aria-pressed'), 'true');

  await page.locator('#help-toggle').click();
  await page.locator('#help-menu [data-action="shortcuts"]').click();
  assert.equal(await page.getByRole('dialog', {name: 'Keyboard shortcuts'}).isVisible(), true);
  assert.match(await page.locator('#help-content').textContent(), /Copy canvas view/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#help-dialog').isHidden(), true);
});

test('the floating Clear Canvas button asks for confirmation and preserves ink on Cancel', async () => {
  await stubDialogs();
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#undo').disabled && document.querySelector('#paper').value === 'blank');
  const clear = page.locator('#clear-canvas');
  assert.equal(await clear.isDisabled(), true);
  await page.locator('button[data-tool="pen"]').click();
  await page.locator('#board').hover({position: {x: 180, y: 160}});
  await draw();

  await clear.click({timeout: 2500});
  const confirmation = page.getByRole('dialog', {name: 'Clear canvas?'});
  assert.equal(await confirmation.isVisible(), true);
  assert.equal(await page.locator('#clear-cancel').evaluate(button => button === document.activeElement), true);
  await page.locator('#clear-cancel').click();
  assert.equal(await confirmation.isHidden(), true);
  assert.equal(await clear.isEnabled(), true);

  await clear.click();
  await page.locator('#clear-confirm').click();
  await page.waitForFunction(() => document.querySelector('#clear-canvas').disabled);
  await page.keyboard.press('Control+z');
  assert.equal(await clear.isEnabled(), true);
});

test('primary stylus button and Shift constrain selected shapes without drawing on hover', async () => {
  const path = join(profile, 'Constrained.sharkboard');
  await stubDialogs({board: path});
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Untitled' && document.querySelector('#undo').disabled);
  await page.locator('#settings-toggle').click();
  await page.locator('[data-stylus-button="1"] select').selectOption('constrain');
  await page.locator('#settings-close').click();

  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator('#board').boundingBox();
  const send = (type, x, y, button, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x: box.x + x, y: box.y + y, button, buttons, pointerType: 'pen', force: 0.5, clickCount: 1,
  });
  try {
    await page.locator('button[data-tool="rectangle"]').click();
    await send('mousePressed', 230, 170, 'middle', 4);
    await send('mouseMoved', 310, 200, 'none', 4);
    await send('mouseReleased', 310, 200, 'middle', 0);
    assert.equal(await page.locator('#undo').isDisabled(), true);

    await send('mousePressed', 230, 170, 'middle', 4);
    await send('mousePressed', 230, 170, 'left', 5);
    await send('mouseMoved', 310, 200, 'none', 5);
    await send('mouseReleased', 310, 200, 'left', 4);
    await send('mouseReleased', 310, 200, 'middle', 0);

    await page.locator('button[data-tool="ellipse"]').click();
    await send('mousePressed', 390, 180, 'left', 1);
    await send('mousePressed', 390, 180, 'middle', 5);
    await send('mouseMoved', 465, 220, 'none', 5);
    await send('mouseReleased', 465, 220, 'left', 4);
    await send('mouseReleased', 465, 220, 'middle', 0);

    await page.locator('button[data-tool="line"]').click();
    await page.keyboard.down('Shift');
    await send('mousePressed', 560, 170, 'left', 1);
    await send('mouseMoved', 635, 232, 'none', 1);
    await send('mouseReleased', 635, 232, 'left', 0);
    await page.keyboard.up('Shift');

    await fileMenu('save-as');
    await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Constrained');
    const {marks} = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(marks.map(mark => mark.tool), ['rectangle', 'ellipse', 'line']);
    for (const {points: [start, end]} of marks) {
      assert.ok(Math.abs(end.x - start.x) > 25);
      assert.ok(Math.abs(Math.abs(end.x - start.x) - Math.abs(end.y - start.y)) < 0.01);
    }
  } finally {
    await page.keyboard.up('Shift');
    await cdp.detach();
  }
});

test('Eraser rubs out part of a stroke and Delete removes the entire stroke', async () => {
  const path = join(profile, 'Rubbed.sharkboard');
  await stubDialogs({board: path});
  await fileMenu('new');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Untitled' && document.querySelector('#undo').disabled);
  await page.locator('#settings-toggle').click();
  await page.locator('#pen-only').uncheck();
  await page.locator('#settings-close').click();
  await page.locator('button[data-tool="pen"]').click();
  await page.locator('button[data-color="#222624"]').click();
  const board = page.locator('#board');
  const box = await board.boundingBox();
  async function stroke(x, y, endX, endY) {
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + endX, box.y + endY, {steps: 12});
    await page.mouse.up();
  }
  const row = async () => board.evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const scale = canvas.width / canvas.clientWidth;
    const ctx = canvas.getContext('2d');
    return [360, 450, 540].map(x => ctx.getImageData(Math.round(x * scale), Math.round(300 * scale), 1, 1).data[0] < 150);
  });

  await stroke(300, 300, 600, 300);
  assert.deepEqual(await row(), [true, true, true]);
  await page.getByRole('button', {name: 'Eraser', exact: true}).click();
  assert.equal(await page.locator('#size-section').isVisible(), true);
  await stroke(450, 265, 450, 335);
  assert.deepEqual(await row(), [true, false, true]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await row(), [true, true, true]);
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await row(), [true, false, true]);

  await fileMenu('save-as');
  await page.waitForFunction(() => document.querySelector('#document-name').textContent === 'Rubbed');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(saved.marks.length, 1);
  assert.ok(saved.marks[0].erasures.length);

  await page.getByRole('button', {name: 'Delete stroke', exact: true}).click();
  assert.equal(await page.locator('#size-section').isHidden(), true);
  await page.mouse.move(box.x + 450, box.y + 300);
  const pointer = page.locator('canvas[data-board-pointer]');
  assert.equal(await pointer.getAttribute('data-kind'), 'delete');
  assert.deepEqual(await pointer.evaluate(canvas => {
    const scale = canvas.width / canvas.clientWidth;
    const center = Math.floor(canvas.width / 2);
    const ctx = canvas.getContext('2d');
    return [[0, 0], [3, 3], [3, -3], [5, 0]].map(([dx, dy]) =>
      ctx.getImageData(center + Math.round(dx * scale), center + Math.round(dy * scale), 1, 1).data[3] > 0);
  }), [true, true, true, false]);
  await page.mouse.click(box.x + 450, box.y + 300);
  assert.deepEqual(await row(), [true, false, true]);
  await page.mouse.click(box.x + 360, box.y + 300);
  assert.deepEqual(await row(), [false, false, false]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await row(), [true, false, true]);
});
