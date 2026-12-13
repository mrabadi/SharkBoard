import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {_electron as electron} from 'playwright';

const project = fileURLToPath(new URL('..', import.meta.url));

test('the drawing surface fills the window with or without tools at desktop and compact sizes', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'sharkboard-layout-'));
  t.after(() => rm(profile, {recursive: true, force: true}));
  const app = await electron.launch({
    executablePath: process.env.SHARKBOARD_ELECTRON_PATH || undefined,
    args: [project, `--user-data-dir=${profile}`],
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.title === 'Untitled · SharkBoard');
    await app.evaluate(async ({BrowserWindow}) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window.isVisible()) await new Promise(resolve => window.once('show', resolve));
    });
    const board = page.locator('#board');
    const frame = () => board.evaluate(canvas => {
      const {x, y, width, height} = canvas.getBoundingClientRect();
      return {x, y, width, height};
    });

    for (const compact of [false, true]) {
      if (compact) {
        await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(560, 470));
        await page.waitForFunction(() => innerWidth === 560 && innerHeight === 470);
      }
      const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
      const editingFrame = await frame();
      assert.deepEqual(editingFrame, {x: 0, y: 0, width, height});
      assert.equal(await board.evaluate(canvas => [
        [1, 1], [innerWidth - 2, 1], [1, innerHeight - 2], [innerWidth - 2, innerHeight - 2],
      ].every(([x, y]) => document.elementFromPoint(x, y) === canvas)), true);
      const pen = await page.getByRole('button', {name: 'Pen', exact: true}).boundingBox();
      assert.ok(pen.x > width / 2 && pen.height >= 38 && pen.width >= 38, 'the pen is a generous target on the right');
      const toolbar = await page.locator('.board-toolbar').boundingBox();
      const zoom = await page.locator('.zoom').boundingBox();
      assert.ok(toolbar.x + toolbar.width + 8 <= zoom.x, 'board and zoom controls stay clear of each other');

      await page.locator('#focus-toggle').click();
      assert.equal(await page.locator('.tools-panel').isHidden(), true);
      assert.deepEqual(await frame(), editingFrame);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.tools-panel').isVisible(), true);
      assert.deepEqual(await frame(), editingFrame);
    }
    await t.test('the hovering pen shows a small filled dot without intercepting toolbar clicks', async () => {
      const settings = await page.locator('#settings-toggle').boundingBox();
      const x = Math.round(settings.x + settings.width / 2);
      const y = Math.round(settings.y + settings.height / 2);
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y, pointerType: 'pen'});
        const dot = page.locator('.pen-ui-cursor');
        await dot.waitFor();
        const appearance = await dot.evaluate(element => {
          const {x, y, width, height} = element.getBoundingClientRect();
          return {x, y, width, height, fill: getComputedStyle(element).backgroundColor};
        });
        assert.deepEqual(appearance, {x: x - 3, y: y - 3, width: 6, height: 6, fill: 'rgb(35, 28, 33)'});
        assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('button')?.id, [x, y]), 'settings-toggle');
      } finally {
        await cdp.detach();
      }
    });
  } finally {
    await app.evaluate(({app}) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
});
