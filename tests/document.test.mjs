import assert from 'node:assert/strict';
import test from 'node:test';

test('a SharkBoard file round-trips pressure, paper, and canvas mode', async () => {
  const { createDocument, parseDocument, serializeDocument } = await import('../renderer/document.mjs');
  const marks = [{ tool: 'pen', color: '#183360', size: 3, points: [
    { x: -15.5, y: 0, pressure: 0 }, { x: 25, y: 1057, pressure: 1 },
  ] }];
  const document = createDocument({ paper: 'dots', mode: 'fixed', marks });
  marks[0].points[0].x = 999;
  assert.deepEqual(parseDocument(serializeDocument(document)), {
    format: 'sharkboard', version: 1, paper: 'dots', mode: 'fixed', marks: [
      { tool: 'pen', color: '#183360', size: 3, points: [
        { x: -15.5, y: 0, pressure: 0 }, { x: 25, y: 1057, pressure: 1 },
      ] },
    ],
  });
  assert.deepEqual(createDocument(), {
    format: 'sharkboard', version: 1, paper: 'blank', mode: 'continuous', marks: [],
  });
});

test('unreadable, foreign, and corrupt board files are rejected before reaching the canvas', async () => {
  const { parseDocument, serializeDocument } = await import('../renderer/document.mjs');
  assert.throws(() => parseDocument('{"format":"sharkboard"'), /invalid JSON/);
  assert.throws(() => parseDocument('{"format":"excalidraw","version":1}'), /SharkBoard file/);
  assert.throws(() => parseDocument('{"format":"sharkboard","version":3}'), /version/);
  const base = { format: 'sharkboard', version: 1, paper: 'grid', mode: 'continuous', marks: [] };
  assert.throws(() => serializeDocument({ ...base, paper: 'hex' }), /paper/);
  const mark = { tool: 'line', color: '#121212', size: 3, points: [{ x: 0, y: 0 }, { x: 4, y: 5 }] };
  assert.throws(() => serializeDocument({ ...base, marks: [{ ...mark, size: NaN }] }), /stroke/);
  assert.throws(() => serializeDocument({
    ...base, marks: [{ ...mark, points: [{ x: 0, y: 0, pressure: 2 }] }],
  }), /point/);
});

test('native save, Save As, open, and latest-first recents keep board files editable', async (t) => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createFileService } = await import('../desktop/files.cjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'sharkboard-files-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const first = join(directory, 'Notes.sharkboard');
  const second = join(directory, 'Algebra.sharkboard');
  const saveResults = [{ canceled: false, filePath: join(directory, 'Notes') }, { canceled: false, filePath: second }];
  const openResults = [{ canceled: true, filePaths: [] }, { canceled: false, filePaths: [first] }];
  const bridge = {
    userData: join(directory, 'profile'),
    dialog: {
      showSaveDialog: async () => saveResults.shift(),
      showOpenDialog: async () => openResults.shift(),
    },
  };

  const files = createFileService(bridge);
  const blank = createDocument();
  const written = createDocument({ paper: 'lines', mode: 'fixed', marks: [
    { tool: 'pen', color: '#182123', size: 4, points: [{ x: 18, y: 19, pressure: 0.7 }] },
  ] });
  assert.deepEqual(await files.save({ document: blank }), { path: first, name: 'Notes.sharkboard' });
  await files.save({ document: written, path: first });
  assert.deepEqual(JSON.parse(await readFile(first, 'utf8')), written);
  assert.deepEqual(await files.save({ document: blank, path: first, saveAs: true }), { path: second, name: 'Algebra.sharkboard' });
  assert.equal(await files.open(), null);
  assert.deepEqual(await files.open(), { path: first, name: 'Notes.sharkboard', document: written });
  assert.deepEqual(await createFileService(bridge).listRecent(), [
    { path: first, name: 'Notes.sharkboard' }, { path: second, name: 'Algebra.sharkboard' },
  ]);
  assert.deepEqual(await files.openRecent(second), { path: second, name: 'Algebra.sharkboard', document: blank });
  assert.deepEqual(await files.clearRecent(), []);
  assert.deepEqual(await createFileService(bridge).listRecent(), []);
});

test('replacing an existing board atomically preserves its link and file permissions', async (t) => {
  const { lstat, mkdtemp, readFile, rm, stat, symlink, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createFileService } = await import('../desktop/files.cjs');
  const { createDocument, serializeDocument } = await import('../renderer/document.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'sharkboard-replace-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = join(dir, 'Original.sharkboard');
  const link = join(dir, 'Alias.sharkboard');
  await writeFile(target, serializeDocument(createDocument()), { mode: 0o640 });
  await symlink(target, link);
  const files = createFileService({
    userData: join(dir, 'profile'),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [link] }) },
  });
  const opened = await files.open();
  const board = createDocument({ paper: 'grid' });
  await files.save({ document: board, path: opened.path });
  assert.ok((await lstat(link)).isSymbolicLink());
  assert.equal((await stat(target)).mode & 0o777, 0o640);
  assert.equal(await readFile(target, 'utf8'), serializeDocument(board));
});

test('PDF export emits US Letter vector pages for distant ink without printing empty gaps', async () => {
  const { createPDF } = await import('../desktop/pdf.mjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const document = createDocument({ paper: 'lines', marks: [
    { tool: 'line', color: '#ff0000', size: 5, points: [{ x: 80, y: 80 }, { x: 290, y: 230 }] },
    { tool: 'arrow', color: '#0000ff', size: 3, points: [{ x: 80, y: 22180 }, { x: 290, y: 22230 }] },
  ] });
  const pdf = new TextDecoder().decode(createPDF(document));
  const streams = [...pdf.matchAll(/stream\n([^]*?)\nendstream/g)].map(([, stream]) => stream).filter(stream => stream.includes('/Paper scn'));
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /\/Count 2/);
  assert.equal((pdf.match(/\/MediaBox \[0 0 612 792\]/g) ?? []).length, 2);
  assert.equal(streams.length, 2);
  assert.match(streams[0], /1 0 0 RG/);
  assert.match(streams[1], /0 0 1 RG/);
  assert.match(streams[0], /80 80 m 290 230 l/);
  assert.doesNotMatch(pdf, /\/Subtype \/Image/);
  assert.match(pdf, /startxref\n\d+\n%%EOF/);
});

test('PDF export saves through the native dialog and never becomes a recent editable board', async (t) => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createFileService } = await import('../desktop/files.cjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'sharkboard-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filename = join(dir, 'lecture.pdf');
  const exportOptions = [];
  const dialog = { async showSaveDialog(options) {
    exportOptions.push(options);
    return exportOptions.length === 1 ? { canceled: true } : { canceled: false, filePath: filename };
  } };
  const files = createFileService({ dialog, userData: dir });
  const request = { document: createDocument({ mode: 'fixed' }), suggestedName: 'Lecture.sharkboard' };
  assert.equal(await files.exportPDF(request), null);
  assert.deepEqual(await files.exportPDF(request), { path: filename, name: 'lecture.pdf' });
  assert.equal(exportOptions[1].defaultPath, 'Lecture.pdf');
  assert.match(await readFile(filename, 'utf8'), /^%PDF-1\.4/);
  assert.deepEqual(await files.listRecent(), []);
});

test('a board opened by the desktop shell becomes a writable recent entry', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createFileService } = await import('../desktop/files.cjs');
  const { createDocument, serializeDocument } = await import('../renderer/document.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'sharkboard-shell-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filename = join(dir, 'Geometry.SHARKBOARD');
  const board = createDocument({ paper: 'dots' });
  await writeFile(filename, serializeDocument(board));
  const files = createFileService({ dialog: {}, userData: dir });
  assert.deepEqual(await files.openPath(filename), { path: filename, name: 'Geometry.SHARKBOARD', document: board });
  await files.save({ document: createDocument(), path: filename });
  await rm(filename);
  await assert.rejects(files.openRecent(filename), /moved or removed/);
  assert.deepEqual(await files.listRecent(), []);
});

test('PDF exports fractional stylus coordinates using legal PDF decimals', async () => {
  const { createPDF } = await import('../desktop/pdf.mjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const board = createDocument({ mode: 'fixed', marks: [
    { tool: 'line', color: '#222222', size: 1, points: [{ x: 0.0000001, y: 80.001 }, { x: 15, y: 160 }] },
  ] });
  const pdf = new TextDecoder().decode(createPDF(board));
  assert.match(pdf, /0\.0000001 80\.001 m 15 160 l/);
  assert.doesNotMatch(pdf, /\b\d(?:\.\d+)?e[+-]\d+\b/);
});

test('partially erased ink round-trips with its own format version and an independent snapshot', async () => {
  const { createDocument, parseDocument, serializeDocument } = await import('../renderer/document.mjs');
  const points = [{ x: 15, y: 85 }, { x: 15, y: 105 }];
  const mark = {
    tool: 'pen', color: '#123456', size: 8, points: [{ x: 0, y: 96, pressure: 0.35 }, { x: 45, y: 96, pressure: 0.82 }],
    erasures: [{ size: 10, points }],
  };
  const board = createDocument({ paper: 'grid', marks: [mark] });
  mark.erasures[0].size = 30;
  points[0].x = 20;
  assert.equal(board.version, 2);
  assert.equal(createDocument().version, 1);
  assert.deepEqual(parseDocument(serializeDocument(board)), {
    ...board,
    marks: [{
      ...mark,
      erasures: [{ size: 10, points: [{ x: 15, y: 85 }, { x: 15, y: 105 }] }],
    }],
  });
});

test('vector PDF scopes overlapping eraser cuts to the affected ink on both pages', async () => {
  const { createPDF } = await import('../desktop/pdf.mjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const board = createDocument({ paper: 'grid', marks: [
    {
      tool: 'line', color: '#ff0000', size: 12, points: [{ x: 50, y: 1030 }, { x: 300, y: 1080 }],
      erasures: [
        { size: 40, points: [{ x: 160, y: 1040 }, { x: 160, y: 1080 }] },
        { size: 40, points: [{ x: 195, y: 1056 }] },
      ],
    },
    { tool: 'line', color: '#0000ff', size: 8, points: [{ x: 60, y: 1030 }, { x: 310, y: 1080 }] },
  ] });
  const pdf = new TextDecoder().decode(createPDF(board));
  assert.match(pdf, /\/Count 2/);
  assert.doesNotMatch(pdf, /\/Subtype \/Image/);
  const pages = [...pdf.matchAll(/stream\n([^]*?)\nendstream/g)].map(([, stream]) => stream)
    .filter(page => page.includes('/Paper scn'));
  assert.equal(pages.length, 2);
  for (const page of pages) {
    assert.equal((page.match(/W\* n/g) ?? []).length, 2);
    assert.match(page, /q\n[^]*W\* n\n[^]*W\* n\n[^]*1 0 0 RG[^]*\nQ\n[^]*0 0 1 RG/);
  }
});

test('PDF refuses out-of-range erasure bounds before emitting invalid path numbers', async () => {
  const { createPDF } = await import('../desktop/pdf.mjs');
  const { createDocument } = await import('../renderer/document.mjs');
  const document = createDocument({ marks: [{
    tool: 'pen', color: '#183360', size: 8, points: [{ x: 96, y: 96 }],
    erasures: [{ size: 1e25, points: [{ x: 96, y: 96 }] }],
  }] });
  assert.throws(() => createPDF(document), /PDF export range/);
});
