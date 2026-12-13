import {
  erasureSegments, markSegments, PAPER_BACKGROUND, PAPER_DOT, PAPER_HEIGHT, PAPER_INK, PAPER_STEP, PAPER_WIDTH,
} from '../renderer/drawing.mjs';
import { createDocument } from '../renderer/document.mjs';

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MAX_PAGES = 500;
const HALF_STEP = PAPER_STEP / 2;
const MARGIN = 12;

// PDF real numbers use decimals, with no exponential notation.
const number = value => value.toFixed(10).replace(/\.?0+$/, '');
const color = hex => [1, 3, 5].map(offset => number(parseInt(hex.slice(offset, offset + 2), 16) / 255)).join(' ');

function stream(content, entries = '') {
  return `<< ${entries}/Length ${content.length} >>\nstream\n${content}\nendstream`;
}

function circlePath(x, y, radius) {
  const right = number(x + radius);
  const left = number(x - radius);
  const top = number(y + radius);
  const bottom = number(y - radius);
  const tangent = radius * 0.55228475;
  const a = number(x - tangent);
  const b = number(x + tangent);
  const c = number(y - tangent);
  const d = number(y + tangent);
  const centerX = number(x);
  const centerY = number(y);
  return `${right} ${centerY} m ${right} ${d} ${b} ${top} ${centerX} ${top} c `
    + `${a} ${top} ${left} ${d} ${left} ${centerY} c ${left} ${c} ${a} ${bottom} ${centerX} ${bottom} c `
    + `${b} ${bottom} ${right} ${c} ${right} ${centerY} c`;
}

function capsulePath({ x1, y1, x2, y2, width }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const radius = width / 2;
  if (!length) return circlePath(x1, y1, radius);
  const cos = (x2 - x1) / length;
  const sin = (y2 - y1) / length;
  const tangent = radius * 0.55228475;
  const point = (x, y) => `${number(x1 + x * cos - y * sin)} ${number(y1 + x * sin + y * cos)}`;
  return `${point(0, -radius)} m ${point(length, -radius)} l `
    + `${point(length + tangent, -radius)} ${point(length + radius, -tangent)} ${point(length + radius, 0)} c `
    + `${point(length + radius, tangent)} ${point(length + tangent, radius)} ${point(length, radius)} c `
    + `${point(0, radius)} l ${point(-tangent, radius)} ${point(-radius, tangent)} ${point(-radius, 0)} c `
    + `${point(-radius, -tangent)} ${point(-tangent, -radius)} ${point(0, -radius)} c`;
}

function strokeBounds({ x1, x2, y1, y2, width }) {
  const radius = width / 2;
  const bounds = {
    left: Math.min(x1, x2) - radius,
    right: Math.max(x1, x2) + radius,
    top: Math.min(y1, y2) - radius,
    bottom: Math.max(y1, y2) + radius,
  };
  if (!Object.values(bounds).every(value => Math.abs(value) <= 1e9)) {
    throw new Error('The drawing extends beyond the PDF export range.');
  }
  return bounds;
}

function arrangePages(board) {
  const ink = [];
  let leftmost = Infinity;
  let rightmost = -Infinity;
  let topmost = Infinity;
  for (const mark of board.marks) {
    const cuts = mark.erasures?.length
      ? erasureSegments(mark).map(cut => ({ ...cut, ...strokeBounds(cut) }))
      : undefined;
    for (const segment of markSegments(mark)) {
      const bounds = strokeBounds(segment);
      const { left, right, top } = bounds;
      ink.push({ ...segment, ...bounds, color: mark.color, cuts });
      leftmost = Math.min(leftmost, left);
      rightmost = Math.max(rightmost, right);
      topmost = Math.min(topmost, top);
    }
  }

  if (board.mode === 'fixed' || !ink.length) {
    const visible = ink.filter(({ left, right, top, bottom }) =>
      right >= 0 && left <= PAPER_WIDTH && bottom >= 0 && top <= PAPER_HEIGHT);
    return { left: 0, top: 0, width: PAPER_WIDTH, height: PAPER_HEIGHT, pages: [[0, visible]] };
  }

  const minimumWidth = Math.max(PAPER_WIDTH, rightmost - leftmost + 2 * MARGIN);
  // Keep the same pattern phase across adjacent pages.
  const height = Math.ceil((minimumWidth / PAPER_WIDTH) * (PAPER_HEIGHT / PAPER_STEP)) * PAPER_STEP;
  const width = height * (PAPER_WIDTH / PAPER_HEIGHT);
  const left = Math.min(leftmost - MARGIN, Math.max(0, rightmost + MARGIN - width));
  const top = Math.min(0, Math.floor(topmost / PAPER_STEP) * PAPER_STEP);
  const pages = new Map();
  for (const segment of ink) {
    const from = Math.floor((segment.top - top) / height);
    const to = Math.floor((segment.bottom - top) / height);
    if (to - from >= MAX_PAGES) throw new Error('The drawing spans too many pages for a single PDF.');
    for (let index = from; index <= to; index += 1) {
      if (!pages.has(index)) pages.set(index, []);
      pages.get(index).push(segment);
      if (pages.size > MAX_PAGES) throw new Error('The drawing spans too many pages for a single PDF.');
    }
  }
  return { left, top, width, height, pages: [...pages].sort(([a], [b]) => a - b) };
}

function paperPattern(paper, scale, { left, top }) {
  const entries = ' /Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1'
    + ` /BBox [0 0 ${PAPER_STEP} ${PAPER_STEP}] /XStep ${PAPER_STEP} /YStep ${PAPER_STEP}`
    + ` /Matrix [${number(scale)} 0 0 ${number(-scale)} ${number(-(left % PAPER_STEP + HALF_STEP) * scale)}`
    + ` ${number(PAGE_HEIGHT + (top % PAPER_STEP + HALF_STEP) * scale)}] /Resources << >> `;

  if (paper === 'dots') {
    return stream(`${color(PAPER_DOT)} rg ${circlePath(HALF_STEP, HALF_STEP, 1)} f`, entries);
  }
  const horizontal = `0 ${HALF_STEP} m ${PAPER_STEP} ${HALF_STEP} l`;
  const vertical = paper === 'grid' ? ` ${HALF_STEP} 0 m ${HALF_STEP} ${PAPER_STEP} l` : '';
  return stream(`${color(PAPER_INK)} RG 1 w ${horizontal}${vertical} S`, entries);
}

function inkCommands(segments) {
  const commands = ['1 J 1 j'];
  let currentColor;
  let currentWidth;
  let hasPath = false;
  for (const piece of segments) {
    const { x1, y1, x2, y2, width, color: inkColor } = piece;
    const dot = x1 === x2 && y1 === y2;
    if (hasPath && (inkColor !== currentColor || width !== currentWidth || dot)) {
      commands.push('S');
      hasPath = false;
    }
    if (inkColor !== currentColor) {
      const tint = color(inkColor);
      commands.push(`${tint} RG ${tint} rg`);
      currentColor = inkColor;
    }
    if (dot) {
      commands.push(`${circlePath(x1, y1, width / 2)} f`);
    } else {
      if (width !== currentWidth) {
        commands.push(`${number(width)} w`);
        currentWidth = width;
      }
      commands.push(`${number(x1)} ${number(y1)} m ${number(x2)} ${number(y2)} l`);
      hasPath = true;
    }
  }
  if (hasPath) commands.push('S');
  return commands.join('\n');
}

function pageInkCommands(segments, { left, top, width, height }) {
  if (!segments.some(segment => segment.cuts)) return inkCommands(segments);

  const right = left + width;
  const bottom = top + height;
  const outside = `${number(left - 1)} ${number(top - 1)} ${number(width + 2)} ${number(height + 2)} re`;
  const commands = [];
  let first = 0;
  while (first < segments.length) {
    const { cuts } = segments[first];
    let end = first + 1;
    while (end < segments.length && segments[end].cuts === cuts) end++;
    const ink = inkCommands(segments.slice(first, end));
    const visibleCuts = cuts?.filter(cut => cut.right >= left && cut.left <= right && cut.bottom >= top && cut.top <= bottom);
    if (visibleCuts?.length) {
      commands.push('q');
      // Intersect each capsule's inverse clip separately so overlapping erasures stay erased.
      for (const cut of visibleCuts) commands.push(`${outside} ${capsulePath(cut)} h W* n`);
      commands.push(ink, 'Q');
    } else {
      commands.push(ink);
    }
    first = end;
  }
  return commands.join('\n');
}

export function createPDF(document) {
  const board = createDocument(document);
  const layout = arrangePages(board);
  const scale = PAGE_WIDTH / layout.width;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', ''];
  const patterned = board.paper !== 'blank';
  if (patterned) objects.push(paperPattern(board.paper, scale, layout));
  const kids = [];
  const sheet = `0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT} re f`;
  for (const [index, ink] of layout.pages) {
    const top = layout.top + index * layout.height;
    const resources = patterned ? '<< /Pattern << /Paper 3 0 R >> >>' : '<< >>';
    const content = [
      `${color(PAPER_BACKGROUND)} rg ${sheet}`,
      patterned ? `/Pattern cs /Paper scn ${sheet}` : '',
      `${number(scale)} 0 0 ${number(-scale)} ${number(-layout.left * scale)} ${number(PAGE_HEIGHT + top * scale)} cm`,
      pageInkCommands(ink, { ...layout, top }),
    ].filter(Boolean).join('\n');
    const pageRef = objects.length + 1;
    kids.push(`${pageRef} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]`
      + ` /Resources ${resources} /Contents ${pageRef + 1} 0 R >>`, stream(content));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;

  // Every object is ASCII, so string offsets are PDF byte offsets.
  let pdf = '%PDF-1.4\n';
  const xref = ['0000000000 65535 f '];
  for (const [index, object] of objects.entries()) {
    xref.push(`${String(pdf.length).padStart(10, '0')} 00000 n `);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const offset = pdf.length;
  pdf += `xref\n0 ${xref.length}\n${xref.join('\n')}\ntrailer\n<< /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
