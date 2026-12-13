export const PAPER_WIDTH = 816
export const PAPER_HEIGHT = 1056
export const PAPER_STEP = 24
export const PAPER_INK = '#e1e5ed'
export const PAPER_DOT = '#d4dae5'
export const PAPER_BACKGROUND = '#fffefa'

function segment(from, to, width) {
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y, width }
}

function sweepSegments(points, size) {
  if (!points.length) return []
  const sweep = []
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]
    const to = points[index]
    if (from.x !== to.x || from.y !== to.y) sweep.push(segment(from, to, size))
  }
  return sweep.length ? sweep : [segment(points[0], points[0], size)]
}

const erasureCache = new WeakMap()

export function erasureSegments({ erasures }) {
  if (!erasures?.length) return []
  let segments = erasureCache.get(erasures)
  if (!segments) {
    segments = erasures.flatMap(({ size, points }) => sweepSegments(points, size))
    erasureCache.set(erasures, segments)
  }
  return segments
}

function penWidth(size, from, to) {
  if (from.pressure === undefined && to.pressure === undefined) return size
  const pressure = ((from.pressure ?? to.pressure) + (to.pressure ?? from.pressure)) / 2
  return size * (0.28 + 0.92 * Math.pow(Math.max(0, Math.min(1, pressure)), 0.7))
}

export function markSegments({ tool, points, size }) {
  if (!points.length) return []
  const first = points[0]
  const last = points.at(-1)
  if (tool === 'pen') {
    if (points.length === 1) return [segment(first, first, penWidth(size, first, first))]
    return points.slice(1).map((point, index) => segment(points[index], point, penWidth(size, points[index], point)))
  }

  if (tool === 'rectangle') {
    const top = { x: last.x, y: first.y }
    const bottom = { x: first.x, y: last.y }
    return [segment(first, top, size), segment(top, last, size), segment(last, bottom, size), segment(bottom, first, size)]
  }

  if (tool === 'ellipse' && first.x !== last.x && first.y !== last.y) {
    const radiusX = Math.abs(last.x - first.x) / 2
    const radiusY = Math.abs(last.y - first.y) / 2
    const center = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }
    const maxRadius = Math.max(radiusX, radiusY)
    const angularStep = Math.acos(Math.max(-1, 1 - 0.065 / maxRadius))
    const count = Math.max(16, Math.min(256, Math.ceil(Math.PI / angularStep)))
    const outline = Array.from({ length: count }, (_, index) => {
      const angle = 2 * Math.PI * index / count
      return { x: center.x + radiusX * Math.cos(angle), y: center.y + radiusY * Math.sin(angle) }
    })
    return outline.map((point, index) => segment(point, outline[(index + 1) % count], size))
  }

  const shaft = segment(first, last, size)
  if (tool !== 'arrow') return [shaft]
  const dx = last.x - first.x
  const dy = last.y - first.y
  const length = Math.hypot(dx, dy)
  if (!length) return [shaft]
  const angle = Math.atan2(dy, dx)
  const head = Math.min(length * 0.55, 11 + size * 2)
  const leg = side => {
    const direction = angle + side * Math.PI / 6
    return segment(last, { x: last.x - head * Math.cos(direction), y: last.y - head * Math.sin(direction) }, size)
  }
  return [shaft, leg(-1), leg(1)]
}

function clipErasures(ctx, mark) {
  const { left, top, right, bottom } = markGeometry(mark).bounds
  for (const { x1, y1, x2, y2, width } of erasureSegments(mark)) {
    const radius = width / 2
    ctx.beginPath()
    ctx.rect(left - 1, top - 1, right - left + 2, bottom - top + 2)
    if (x1 === x2 && y1 === y2) {
      ctx.moveTo(x1 + radius, y1)
      ctx.arc(x1, y1, radius, 0, 2 * Math.PI)
    } else {
      const angle = Math.atan2(y2 - y1, x2 - x1)
      const normal = angle - Math.PI / 2
      ctx.moveTo(x1 + radius * Math.cos(normal), y1 + radius * Math.sin(normal))
      ctx.arc(x2, y2, radius, normal, normal + Math.PI)
      ctx.arc(x1, y1, radius, normal + Math.PI, normal + 2 * Math.PI)
    }
    // Clip one capsule at a time so overlapping erasures subtract their union.
    ctx.closePath()
    ctx.clip('evenodd')
  }
}

export function drawMark(ctx, mark, segments = markSegments(mark)) {
  const clipped = mark.erasures?.length > 0
  if (clipped) {
    ctx.save()
    clipErasures(ctx, mark)
  }
  ctx.strokeStyle = mark.color
  ctx.fillStyle = mark.color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  let width = 0
  let lastX
  let lastY

  function finishPath() {
    if (width) ctx.stroke()
    width = 0
    lastX = lastY = undefined
  }

  for (const { x1, y1, x2, y2, width: segmentWidth } of segments) {
    if (x1 === x2 && y1 === y2) {
      finishPath()
      ctx.beginPath()
      ctx.arc(x1, y1, segmentWidth / 2, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    if (segmentWidth !== width) {
      finishPath()
      width = segmentWidth
      ctx.lineWidth = width
      ctx.beginPath()
    }
    if (x1 !== lastX || y1 !== lastY) ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    lastX = x2
    lastY = y2
  }
  finishPath()
  if (clipped) ctx.restore()
}

export function smoothStroke(points, strength) {
  const amount = Math.max(0, Math.min(1, strength / 100))
  if (!amount || points.length < 3) return points

  return points.map((point, index) => {
    const before = points[index - 1]
    const after = points[index + 1]
    if (!before || !after) return point

    const incomingX = point.x - before.x
    const incomingY = point.y - before.y
    const outgoingX = after.x - point.x
    const outgoingY = after.y - point.y
    const incoming = Math.hypot(incomingX, incomingY)
    const outgoing = Math.hypot(outgoingX, outgoingY)
    if (!incoming || !outgoing) return point

    // Preserve corners when both neighboring movements are large enough to be deliberate.
    const cosine = (incomingX * outgoingX + incomingY * outgoingY) / (incoming * outgoing)
    const turn = Math.max(0, Math.min(1, 1 - cosine))
    const travel = Math.min(1, Math.min(incoming, outgoing) / (5 + 5 * amount))
    const mix = 0.7 * amount * (1 - 0.97 * turn * travel)
    const along = incoming / (incoming + outgoing)
    return {
      ...point,
      x: point.x + (before.x + (after.x - before.x) * along - point.x) * mix,
      y: point.y + (before.y + (after.y - before.y) * along - point.y) * mix,
    }
  })
}

const geometryCache = new WeakMap()

export function markGeometry(mark) {
  let geometry = geometryCache.get(mark)
  if (geometry) return geometry

  const segments = markSegments(mark)
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const { x1, y1, x2, y2, width } of segments) {
    const radius = width / 2
    bounds.left = Math.min(bounds.left, x1 - radius, x2 - radius)
    bounds.top = Math.min(bounds.top, y1 - radius, y2 - radius)
    bounds.right = Math.max(bounds.right, x1 + radius, x2 + radius)
    bounds.bottom = Math.max(bounds.bottom, y1 + radius, y2 + radius)
  }
  geometry = { bounds, segments }
  geometryCache.set(mark, geometry)
  return geometry
}

function pointToSegmentSquared(x, y, { x1, y1, x2, y2 }) {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSquared = dx * dx + dy * dy
  const along = lengthSquared ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSquared)) : 0
  return (x - x1 - dx * along) ** 2 + (y - y1 - dy * along) ** 2
}

function segmentsClose(first, second, distance) {
  if (Math.max(first.x1, first.x2) + distance < Math.min(second.x1, second.x2)
    || Math.max(second.x1, second.x2) + distance < Math.min(first.x1, first.x2)
    || Math.max(first.y1, first.y2) + distance < Math.min(second.y1, second.y2)
    || Math.max(second.y1, second.y2) + distance < Math.min(first.y1, first.y2)) return false

  const adx = first.x2 - first.x1
  const ady = first.y2 - first.y1
  const bdx = second.x2 - second.x1
  const bdy = second.y2 - second.y1
  const cross = adx * bdy - ady * bdx
  if (cross) {
    const dx = second.x1 - first.x1
    const dy = second.y1 - first.y1
    const alongFirst = (dx * bdy - dy * bdx) / cross
    const alongSecond = (dx * ady - dy * adx) / cross
    if (alongFirst >= 0 && alongFirst <= 1 && alongSecond >= 0 && alongSecond <= 1) return true
  }

  const limit = distance * distance
  return pointToSegmentSquared(first.x1, first.y1, second) <= limit
    || pointToSegmentSquared(first.x2, first.y2, second) <= limit
    || pointToSegmentSquared(second.x1, second.y1, first) <= limit
    || pointToSegmentSquared(second.x2, second.y2, first) <= limit
}

function sweepBounds(points, diameter) {
  const radius = diameter / 2
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const point of points) {
    bounds.left = Math.min(bounds.left, point.x - radius)
    bounds.top = Math.min(bounds.top, point.y - radius)
    bounds.right = Math.max(bounds.right, point.x + radius)
    bounds.bottom = Math.max(bounds.bottom, point.y + radius)
  }
  return bounds
}

function boundsOverlap(first, second) {
  return first.right >= second.left && first.left <= second.right
    && first.bottom >= second.top && first.top <= second.bottom
}

function coveredByErase(capsule, erasures) {
  return erasures.some(erasure => {
    // Eroding the outer capsule by the inner radius leaves a convex capsule.
    const margin = (erasure.width - capsule.width) / 2
    return margin >= 0
      && pointToSegmentSquared(capsule.x1, capsule.y1, erasure) <= margin ** 2
      && pointToSegmentSquared(capsule.x2, capsule.y2, erasure) <= margin ** 2
  })
}

function passesOverInk(sweep, { segments }, erasures) {
  return segments.some(stroke => segmentsClose(stroke, sweep, (sweep.width + stroke.width) / 2))
    && !coveredByErase(sweep, erasures)
}

export function eraseMarks(marks, points, diameter) {
  if (!points.length || !Number.isFinite(diameter) || !(diameter > 0)) return marks
  const path = sweepSegments(points, diameter)
  const bounds = sweepBounds(points, diameter)
  const kept = marks.filter(mark => {
    const geometry = markGeometry(mark)
    if (!boundsOverlap(bounds, geometry.bounds)) return true
    const erased = erasureSegments(mark)
    return !path.some(sweep => passesOverInk(sweep, geometry, erased))
  })
  return kept.length === marks.length ? marks : kept
}

function packErasures(segments) {
  const paths = []
  let previous
  for (const segment of segments) {
    const { x1, y1, x2, y2, width } = segment
    if (!previous || previous.x2 !== x1 || previous.y2 !== y1) {
      paths.push({ size: width, points: [{ x: x1, y: y1 }] })
    }
    if (x1 !== x2 || y1 !== y2) paths.at(-1).points.push({ x: x2, y: y2 })
    previous = segment
  }
  return paths
}

export function rubMarks(marks, points, diameter) {
  if (!points.length || !Number.isFinite(diameter) || !(diameter > 0)) return marks
  const path = sweepSegments(points, diameter)
  const bounds = sweepBounds(points, diameter)
  let changed = false
  const rubbed = []
  for (const mark of marks) {
    const geometry = markGeometry(mark)
    if (!boundsOverlap(bounds, geometry.bounds)) {
      rubbed.push(mark)
      continue
    }
    const previouslyErased = erasureSegments(mark)
    const hits = path.filter(sweep => passesOverInk(sweep, geometry, previouslyErased))
    if (!hits.length) {
      rubbed.push(mark)
      continue
    }

    changed = true
    const erased = [...previouslyErased, ...hits]
    if (geometry.segments.every(stroke => coveredByErase(stroke, erased))) continue
    const cut = { ...mark, erasures: [...(mark.erasures ?? []), ...packErasures(hits)] }
    erasureCache.set(cut.erasures, erased)
    geometryCache.set(cut, geometry)
    rubbed.push(cut)
  }
  return changed ? rubbed : marks
}

export function createDrawing() {
  let marks = []
  const past = []
  const future = []

  function commit(next) {
    if (next === marks) return false
    past.push(marks)
    if (past.length > 100) past.shift()
    marks = next
    future.length = 0
    return true
  }

  return {
    get marks() { return marks },
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    add(mark) {
      return commit([...marks, mark])
    },
    erase(points, diameter) {
      return commit(eraseMarks(marks, points, diameter))
    },
    rub(points, diameter) {
      return commit(rubMarks(marks, points, diameter))
    },
    undo() {
      if (!past.length) return false
      future.push(marks)
      marks = past.pop()
      return true
    },
    redo() {
      if (!future.length) return false
      past.push(marks)
      marks = future.pop()
      return true
    },
    reset(initialMarks = []) {
      marks = [...initialMarks]
      past.length = 0
      future.length = 0
    },
    clear() {
      return marks.length > 0 && commit([])
    },
  }
}
