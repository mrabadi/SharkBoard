import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {_electron as electron} from 'playwright';

const project = fileURLToPath(new URL('..', import.meta.url));

test('the compact desktop palette stays inside the window and applies only confirmed ink colors', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'sharkboard-palette-'));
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
      window.setContentSize(560, 470);
    });
    await page.waitForFunction(() => innerWidth === 560 && innerHeight === 470);
    const quick = page.locator('.palette button[data-color]');
    assert.deepEqual(await quick.evaluateAll(buttons => buttons.map(button => button.dataset.color)), [
      '#222624', '#994a55', '#2f6b57', '#356078', '#b38b30',
    ]);

    const blue = page.locator('.palette [data-color="#356078"]');
    const trigger = page.locator('button#color-picker');
    const dialog = page.getByRole('dialog', {name: 'Ink color'});
    const hex = dialog.getByRole('textbox', {name: 'Hex color'});
    const apply = dialog.getByRole('button', {name: 'Apply color'});
    await blue.click();
    await trigger.click();
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 560 && box.y + box.height <= 470);
    assert.equal(await dialog.locator('button[data-shade]').count(), 62);
    assert.equal(await dialog.locator('.palette-content').evaluate(content => content.scrollHeight <= content.clientHeight), true);
    assert.equal(await hex.inputValue(), '#356078');

    await dialog.getByRole('button', {name: 'Warm white', exact: true}).click();
    assert.equal(await hex.inputValue(), '#fafaf7');
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await blue.getAttribute('aria-pressed'), 'true');

    await page.locator('#tools-toggle').click();
    await page.getByRole('button', {name: 'Ink color…', exact: true}).click();
    await hex.fill('not a color');
    assert.equal(await apply.isDisabled(), true);
    await hex.fill('CAD');
    assert.equal(await dialog.getByRole('slider', {name: 'Red', exact: true}).inputValue(), '204');
    await dialog.getByRole('slider', {name: 'Red', exact: true}).focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    assert.equal(await hex.inputValue(), '#01aadd');
    assert.equal(await dialog.locator('#palette-preview').evaluate(preview => getComputedStyle(preview).backgroundColor), 'rgb(1, 170, 221)');
    await apply.click();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await trigger.getAttribute('aria-pressed'), 'true');

    await trigger.click();
    assert.equal(await hex.inputValue(), '#01aadd');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
  } finally {
    await app.evaluate(({app}) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
});
