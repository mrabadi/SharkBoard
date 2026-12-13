const { randomUUID } = require('node:crypto');
const { constants } = require('node:fs');
const { access, chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');

const BOARD_EXTENSION = '.sharkboard';
const RECENT_LIMIT = 10;

const boardFilter = { name: 'SharkBoard board', extensions: ['sharkboard'] };
const pdfFilter = { name: 'PDF document', extensions: ['pdf'] };
const isBoardPath = filename => typeof filename === 'string' && path.isAbsolute(filename)
  && path.extname(filename).toLowerCase() === BOARD_EXTENSION;
const fileInfo = filename => ({ path: filename, name: path.basename(filename) });

async function writeAtomic(filename, contents) {
  let target = filename;
  let mode = 0o600;
  try {
    target = await realpath(filename);
    const existing = await stat(target);
    if (!existing.isFile()) throw new Error('Choose a file to replace.');
    await access(target, constants.W_OK);
    mode = existing.mode & 0o777;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const scratch = path.join(path.dirname(target), `.sharkboard-${randomUUID()}.tmp`);
  try {
    await writeFile(scratch, contents, { flag: 'wx', mode: 0o600 });
    await chmod(scratch, mode);
    await rename(scratch, target);
  } finally {
    await rm(scratch, { force: true }).catch(() => {});
  }
}

function createFileService({ dialog, getWindow = () => undefined, userData }) {
  const recentFile = path.join(userData, 'recent-boards.json');
  const writableFiles = new Set();
  let recentPaths;
  let queue = Promise.resolve();

  function ordered(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function loadRecent() {
    if (recentPaths) return recentPaths;
    try {
      const data = JSON.parse(await readFile(recentFile, 'utf8'));
      recentPaths = Array.isArray(data) ? [...new Set(data.filter(isBoardPath))].slice(0, RECENT_LIMIT) : [];
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) {
        console.warn('SharkBoard could not read its recent boards.', error);
      }
      recentPaths = [];
    }
    return recentPaths;
  }

  async function storeRecent(paths) {
    recentPaths = paths;
    try {
      await mkdir(userData, { recursive: true });
      await writeAtomic(recentFile, JSON.stringify(paths));
    } catch (error) {
      console.warn('SharkBoard could not update its recent boards.', error);
    }
  }

  async function remember(filename) {
    const paths = await loadRecent();
    if (paths[0] !== filename) {
      await storeRecent([filename, ...paths.filter(entry => entry !== filename)].slice(0, RECENT_LIMIT));
    }
  }

  function showDialog(method, options) {
    const window = getWindow();
    return window ? dialog[method](window, options) : dialog[method](options);
  }

  async function chooseDestination({ defaultPath, extension, filter, title }) {
    const choice = await showDialog('showSaveDialog', { title, defaultPath, filters: [filter] });
    if (choice.canceled || !choice.filePath) return null;

    const chosen = path.resolve(choice.filePath);
    if (path.extname(chosen).toLowerCase() === extension) return chosen;

    const filename = chosen + extension;
    try {
      await stat(filename);
    } catch (error) {
      if (error.code === 'ENOENT') return filename;
      throw error;
    }
    const decision = await showDialog('showMessageBox', {
      type: 'warning',
      message: `Replace “${path.basename(filename)}”?`,
      buttons: ['Cancel', 'Replace'],
      defaultId: 0,
      cancelId: 0,
    });
    return decision.response === 1 ? filename : null;
  }

  async function openBoard(filename) {
    if (!isBoardPath(filename)) throw new Error('Choose a .sharkboard file.');
    const { parseDocument } = await import('../renderer/document.mjs');
    const document = parseDocument(await readFile(filename, 'utf8'));
    writableFiles.add(filename);
    await remember(filename);
    return { ...fileInfo(filename), document };
  }

  return {
    save: ({ document, path: currentPath, saveAs = false }) => ordered(async () => {
      const { serializeDocument } = await import('../renderer/document.mjs');
      const data = serializeDocument(document);
      let filename = currentPath;
      if (!filename || saveAs) {
        filename = await chooseDestination({
          defaultPath: writableFiles.has(currentPath) ? currentPath : 'Untitled.sharkboard',
          extension: BOARD_EXTENSION,
          filter: boardFilter,
          title: saveAs ? 'Save Board As' : 'Save Board',
        });
      } else if (!writableFiles.has(filename)) {
        throw new Error('Open the board or use Save As before overwriting this file.');
      }
      if (!filename) return null;
      await writeAtomic(filename, data);
      writableFiles.add(filename);
      await remember(filename);
      return fileInfo(filename);
    }),
    open: () => ordered(async () => {
      const choice = await showDialog('showOpenDialog', {
        title: 'Open Board',
        properties: ['openFile'],
        filters: [boardFilter],
      });
      return choice.canceled || !choice.filePaths.length ? null : openBoard(choice.filePaths[0]);
    }),
    openPath: filename => ordered(() => openBoard(filename)),
    openRecent: filename => ordered(async () => {
      const paths = await loadRecent();
      if (!paths.includes(filename)) throw new Error('Choose a board from Open Recent.');
      try {
        return await openBoard(filename);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await storeRecent(paths.filter(entry => entry !== filename));
        throw new Error('This recent board was moved or removed.');
      }
    }),
    exportPDF: ({ document, suggestedName = 'Untitled' }) => ordered(async () => {
      const title = path.basename(suggestedName).replace(/\.(sharkboard|pdf)$/i, '') || 'Untitled';
      const filename = await chooseDestination({
        defaultPath: `${title}.pdf`,
        extension: '.pdf',
        filter: pdfFilter,
        title: 'Export PDF',
      });
      if (!filename) return null;
      const { createPDF } = await import('./pdf.mjs');
      await writeAtomic(filename, createPDF(document));
      return fileInfo(filename);
    }),
    listRecent: () => ordered(async () => (await loadRecent()).map(fileInfo)),
    clearRecent: () => ordered(async () => {
      await storeRecent([]);
      return [];
    }),
  };
}

module.exports = { createFileService };
