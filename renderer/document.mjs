export const PAPER_TYPES = Object.freeze(['blank', 'grid', 'lines', 'dots']);
export const CANVAS_MODES = Object.freeze(['continuous', 'fixed']);
const TOOLS = new Set(['pen', 'line', 'arrow', 'rectangle', 'ellipse']);

function copyPoint(point) {
  const { x, y, pressure } = point ?? {};
  const validPressure = pressure === undefined || (Number.isFinite(pressure) && pressure >= 0 && pressure <= 1);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !validPressure) {
    throw new Error('The file contains an invalid drawing point.');
  }
  return pressure === undefined ? { x, y } : { x, y, pressure };
}

function copyMark(mark) {
  const { tool, color, size, points } = mark ?? {};
  if (!TOOLS.has(tool) || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)
    || !Number.isFinite(size) || size <= 0 || !Array.isArray(points) || points.length === 0) {
    throw new Error('The file contains an invalid stroke.');
  }
  return { tool, color, size, points: points.map(copyPoint) };
}

export function createDocument({ paper = 'blank', mode = 'continuous', marks = [] } = {}) {
  if (!PAPER_TYPES.includes(paper)) throw new Error('The file has an unsupported paper pattern.');
  if (!CANVAS_MODES.includes(mode)) throw new Error('The file has an unsupported canvas mode.');
  if (!Array.isArray(marks)) throw new Error('The file is missing its drawing.');
  return { format: 'sharkboard', version: 1, paper, mode, marks: marks.map(copyMark) };
}

function readDocument(document) {
  if (document?.format !== 'sharkboard') throw new Error('Choose a SharkBoard file.');
  if (document.version !== 1) throw new Error('This SharkBoard file version is unsupported.');
  if (!Array.isArray(document.marks)) throw new Error('The file is missing its drawing.');
  return createDocument(document);
}

export function parseDocument(text) {
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error('The SharkBoard file contains invalid JSON.');
  }
  return readDocument(document);
}

export function serializeDocument(document) {
  return JSON.stringify(readDocument(document));
}
