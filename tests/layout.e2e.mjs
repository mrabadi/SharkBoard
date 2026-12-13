import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {_electron as electron} from 'playwright';

const project = fileURLToPath(new URL('..', import.meta.url));

test('the canvas fills its workspace below a full-width header and expands in focus mode', async t => {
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
      const header = await page.locator('.topbar').boundingBox();
      assert.equal(header.x, 0);
      assert.equal(header.y, 0);
      assert.equal(header.width, width);
      assert.ok(header.height >= 52 && header.height <= 56, 'the complete menu and actions fit in a single compact header');
      const save = await page.locator('.top-actions [data-action="save"]').boundingBox();
      const exportPDF = await page.locator('.top-actions [data-action="export-pdf"]').boundingBox();
      assert.equal(save.y, exportPDF.y);
      assert.ok(save.x >= 0 && save.x + save.width <= exportPDF.x && exportPDF.x + exportPDF.width <= width,
        'Save and Export PDF are side by side inside the window');
      const editingFrame = await frame();
      assert.deepEqual(editingFrame, {x: 0, y: header.height, width, height: height - header.height});
      assert.equal(await board.evaluate((canvas, top) => [
        [1, top + 1], [innerWidth - 2, top + 1], [1, innerHeight - 2], [innerWidth - 2, innerHeight - 2],
      ].every(([x, y]) => document.elementFromPoint(x, y) === canvas), header.height), true);

      const rail = await page.locator('.tools-panel').boundingBox();
      assert.ok(rail.width >= 78 && rail.width <= 88 && rail.x > width / 2, 'the tool rail is narrow and right-aligned');
      assert.equal(await page.locator('.tools-panel').evaluate(rail => rail.scrollWidth === rail.clientWidth), true);
      let previousBottom = rail.y;
      for (const name of ['Pen', 'Hand', 'Eraser', 'Delete stroke']) {
        const target = await page.getByRole('button', {name, exact: true}).boundingBox();
        assert.ok(target.y >= previousBottom && target.height >= 38 && target.width >= 38, `${name} has its own stylus-sized row`);
        previousBottom = target.y + target.height;
      }
      const toolbar = await page.locator('.board-toolbar').boundingBox();
      const zoom = await page.locator('.zoom').boundingBox();
      assert.ok(toolbar.x + toolbar.width + 8 <= zoom.x, 'board and zoom controls stay clear of each other');

      await page.locator('#focus-toggle').click();
      assert.equal(await page.locator('.tools-panel').isHidden(), true);
      assert.equal(await page.locator('.topbar').isHidden(), true);
      assert.deepEqual(await frame(), {x: 0, y: 0, width, height});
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
