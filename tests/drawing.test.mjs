import assert from 'node:assert/strict'
import test from 'node:test'
import * as ink from '../renderer/drawing.mjs'
import * as surface from '../renderer/board.mjs'

function line(x1, y1, x2, y2, tool = 'line') {
  return { tool, color: '#234567', size: 4, points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }
}

class FakeCanvas extends EventTarget {
  ownerDocument = { defaultView: { devicePixelRatio: 1 }, createElement: () => new FakeCanvas() }
  calls = []
  dataset = {}
  style = {}
  captures = new Set()

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 }
  }

  getContext() {
    return new Proxy({}, {
      get: (context, method) => context[method] ?? ((...args) => {
        this.calls.push([method, ...args, context.fillStyle])
        if (method === 'createPattern') return { tile: args[0], repetition: args[1] }
      }),
    })
  }

  after(element) { this.pointerLayer = element }
  setAttribute() {}

  setPointerCapture(id) { this.captures.add(id) }
  hasPointerCapture(id) { return this.captures.has(id) }
  releasePointerCapture(id) { this.captures.delete(id) }

  wheel(clientX, clientY, deltaX, deltaY, options = {}) {
    this.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), {
      clientX, clientY, deltaX, deltaY, deltaMode: 0, ...options,
    }))
  }

  pointer(type, clientX, clientY, options = {}) {
    this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      pointerId: 1, pointerType: 'pen', button: 0, buttons: 1, pressure: 0.4, clientX, clientY, ...options,
    }))
  }
}

function testBoard(settings = {}, callbacks = {}) {
  const canvas = new FakeCanvas()
  const drawing = ink.createDrawing()
  const state = { tool: 'pen', paper: 'blank', mode: 'continuous', color: '#234567', size: 4, eraserSize: 18, smoothing: 0, ...settings }
  const board = surface.createBoard(canvas, { drawing, getState: () => state, ...callbacks })
  return { canvas, drawing, state, board }
}

test('undo and redo step through visible ink, and new work discards redo', () => {
  const drawing = ink.createDrawing()
  const first = line(0, 0, 10, 10)
  const second = line(5, 8, 16, 19)
  const alternate = line(8, 2, 9, 16)

  assert.equal(drawing.canUndo, false)
  drawing.add(first)
  drawing.add(second)
  assert.deepEqual(drawing.marks, [first, second])
  assert.equal(drawing.undo(), true)
  assert.deepEqual(drawing.marks, [first])
  assert.equal(drawing.canRedo, true)
  assert.equal(drawing.redo(), true)
  assert.deepEqual(drawing.marks, [first, second])
  drawing.undo()
  drawing.add(alternate)
  assert.deepEqual(drawing.marks, [first, alternate])
  assert.equal(drawing.canRedo, false)
})

test('pen pressure changes ink width while geometric tools retain their outlines', () => {
  const pressureStroke = line(0, 0, 20, 0, 'pen')
  pressureStroke.points = [
    { x: 0, y: 0, pressure: 0.15 },
    { x: 10, y: 0, pressure: 0.15 },
    { x: 20, y: 0, pressure: 0.95 },
  ]

  const penSegments = ink.markSegments(pressureStroke)
  assert.ok(penSegments[0].width < penSegments[1].width)
  assert.deepEqual(ink.markSegments(line(5, 5, 5, 5, 'pen')), [
    { x1: 5, y1: 5, x2: 5, y2: 5, width: 4 },
  ])
  const rectangle = ink.markSegments(line(10, 20, 90, 50, 'rectangle'))
  assert.equal(rectangle.length, 4)
  assert.deepEqual(rectangle[3], { x1: 10, y1: 50, x2: 10, y2: 20, width: 4 })
  const arrow = ink.markSegments(line(0, 0, 40, 0, 'arrow'))
  assert.equal(arrow.length, 3)
  assert.equal(arrow[1].x1, 40)
  assert.ok(arrow[1].y2 * arrow[2].y2 < 0)
  const ellipse = ink.markSegments(line(0, 10, 80, 50, 'ellipse'))
  assert.ok(ellipse.length >= 16)
  assert.equal(ellipse[0].x1, 80)
  assert.equal(ellipse.at(-1).y2, ellipse[0].y1)
})

test('an eraser swipe removes intersecting ink as one undo step', () => {
  const drawing = ink.createDrawing()
  const rectangle = line(10, 10, 90, 90, 'rectangle')
  const middle = line(45, 40, 55, 40)
  const distant = line(106, 10, 125, 10)
  drawing.reset([rectangle, middle, distant])

  assert.equal(drawing.erase([{ x: 50, y: 65 }], 8), false)
  assert.equal(drawing.erase([{ x: 45, y: 25 }, { x: 100, y: 52 }], 16), true)
  assert.deepEqual(drawing.marks, [distant])
  assert.equal(drawing.undo(), true)
  assert.deepEqual(drawing.marks, [rectangle, middle, distant])
  assert.equal(drawing.redo(), true)
  assert.deepEqual(drawing.marks, [distant])
})

test('optional stroke smoothing reduces jitter and preserves deliberate corners and endpoints', () => {
  const jitter = [{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 6, y: -1 }, { x: 9, y: 1 }, { x: 12, y: 0 }]
  assert.equal(ink.smoothStroke(jitter, 0), jitter)
  const medium = ink.smoothStroke(jitter, 50)
  const smooth = ink.smoothStroke(jitter, 100)
  assert.equal(smooth[0], jitter[0])
  assert.equal(smooth.at(-1), jitter.at(-1))
  assert.ok(Math.abs(smooth[2].y) < Math.abs(medium[2].y))
  assert.ok(Math.abs(smooth[2].y) < 0.35)

  const corner = [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 15 }]
  const result = ink.smoothStroke(corner, 100)
  assert.ok(result[1].x > 14.7)
  assert.ok(result[1].y < 0.3)
})

test('a stylus gesture stores pressure and coalesced samples, supports shapes and cancels stray ink', () => {
  let changes = 0
  const { canvas, drawing, state } = testBoard({}, { onChange: () => changes++ })

  canvas.pointer('pointerdown', 20, 30, { pressure: 0.2 })
  canvas.pointer('pointermove', 60, 60, {
    button: -1,
    pressure: 0.8,
    getCoalescedEvents: () => [{ pointerType: 'pen', clientX: 40, clientY: 45, pressure: 0.6 }],
  })
  canvas.pointer('pointerup', 60, 60, { buttons: 0, pressure: 0 })
  assert.deepEqual(drawing.marks.at(-1).points, [
    { x: 20, y: 30, pressure: 0.2 },
    { x: 40, y: 45, pressure: 0.6 },
    { x: 60, y: 60, pressure: 0.8 },
  ])

  state.tool = 'rectangle'
  canvas.pointer('pointerdown', 100, 200)
  canvas.pointer('pointermove', 120, 100, { button: -1 })
  canvas.pointer('pointerup', 180, 120, { buttons: 0 })
  assert.deepEqual(drawing.marks.at(-1), line(100, 200, 180, 120, 'rectangle'))

  canvas.pointer('pointerdown', 10, 10)
  canvas.pointer('pointercancel', 70, 70, { buttons: 0 })
  assert.equal(drawing.marks.length, 2)
  assert.equal(changes, 2)
  assert.equal(canvas.captures.size, 0)
})

test('continuous scrolling and stylus grab move the canvas with cursor-centered zoom', () => {
  let view
  const actions = []
  const { canvas, drawing, board } = testBoard({}, {
    onView: next => { view = next },
    getStylusAction: button => ({ 1: 'undo', 2: 'grab' })[button],
    onAction: action => actions.push(action),
  })
  canvas.wheel(100, 250, 0, 100)
  canvas.pointer('pointerdown', 100, 250, { button: 2, buttons: 2 })
  canvas.pointer('pointermove', 140, 260, { button: -1, buttons: 2 })
  canvas.pointer('pointerup', 140, 260, { button: 2, buttons: 0 })
  canvas.pointer('pointerdown', 140, 260, { button: 1, buttons: 4 })
  canvas.pointer('pointerup', 140, 260, { button: 1, buttons: 0 })
  assert.deepEqual(actions, ['undo'])
  assert.equal(drawing.marks.length, 0)

  canvas.wheel(140, 260, 0, -100, { ctrlKey: true })
  assert.ok(view.zoom > 1)
  canvas.pointer('pointerdown', 140, 260)
  canvas.pointer('pointerup', 140, 260, { buttons: 0 })
  const point = drawing.marks[0].points[0]
  assert.ok(Math.abs(point.x - 100) < 0.001)
  assert.ok(Math.abs(point.y - 350) < 0.001)

  board.resetView()
  assert.equal(view.zoom, 1)
  canvas.pointer('pointerdown', 100, 250)
  canvas.pointer('pointerup', 100, 250, { buttons: 0 })
  assert.equal(drawing.marks[1].points[0].y, 250)
})

test('fixed paper fits and clips a single page while the pattern stays on the sheet', () => {
  let zoom
  const { canvas, drawing, board, state } = testBoard({}, { onView: view => { zoom = view.zoom } })
  state.mode = 'fixed'
  state.paper = 'dots'
  board.render()

  assert.ok(zoom < 1)
  const marginX = (800 - ink.PAPER_WIDTH * zoom) / 2
  const marginY = (600 - ink.PAPER_HEIGHT * zoom) / 2
  assert.ok(canvas.calls.some(([method, x, y, width, height]) =>
    method === 'rect' && x === 0 && y === 0 && width === ink.PAPER_WIDTH && height === ink.PAPER_HEIGHT))
  assert.ok(canvas.calls.some(([method]) => method === 'clip'))
  const patternFill = canvas.calls.find(([method, , , , , style]) => method === 'fillRect' && style?.repetition === 'repeat')
  assert.ok(patternFill)
  assert.ok(patternFill[5].tile.calls.some(([method]) => method === 'arc'))

  canvas.pointer('pointerdown', marginX - 5, marginY + 5)
  canvas.pointer('pointerup', marginX - 5, marginY + 5, { buttons: 0 })
  assert.equal(drawing.marks.length, 0)
  canvas.pointer('pointerdown', marginX + 10 * zoom, marginY + 20 * zoom)
  canvas.pointer('pointerup', 790, 590, { buttons: 0 })
  assert.deepEqual(drawing.marks[0].points.at(-1), { x: ink.PAPER_WIDTH, y: ink.PAPER_HEIGHT, pressure: 0.4 })

  board.zoomBy(2)
  board.fit()
  assert.ok(Math.abs(zoom - (600 - 48) / ink.PAPER_HEIGHT) < 0.001)
})

test('the configured stylus eraser previews a sized circle and removes ink on release', () => {
  let changes = 0
  const { canvas, drawing } = testBoard({ eraserSize: 22 }, { onChange: () => changes++ })
  const hit = line(30, 10, 30, 40)
  const miss = line(80, 10, 80, 40)
  drawing.reset([hit, miss])
  canvas.pointer('pointerdown', 10, 20, { button: 5, buttons: 32 })
  canvas.pointer('pointermove', 32, 20, { button: -1, buttons: 32 })

  assert.equal(canvas.dataset.eraserCursor, 'true')
  assert.match(canvas.pointerLayer.style.transform, /32px, 20px/)
  assert.ok(canvas.pointerLayer.calls.some(([method, x, y, radius]) => method === 'arc' && x === 0 && y === 0 && radius === 11))
  assert.deepEqual(drawing.marks, [hit, miss])
  const sinceFrame = canvas.calls.findLastIndex(([method]) => method === 'setTransform')
  assert.deepEqual(canvas.calls.slice(sinceFrame).filter(([method]) => method === 'moveTo').map(([, x]) => x), [80])

  canvas.pointer('pointerup', 32, 20, { button: 5, buttons: 0 })
  assert.deepEqual(drawing.marks, [miss])
  assert.equal(changes, 1)
  assert.equal(canvas.dataset.eraserCursor, 'false')
  drawing.undo()
  assert.deepEqual(drawing.marks, [hit, miss])
})

test('turning off pressure keeps the configured pen width with stylus input', () => {
  const { canvas, drawing } = testBoard({ pressure: false })
  canvas.pointer('pointerdown', 22, 18, { pressure: 0.15 })
  canvas.pointer('pointermove', 42, 20, { button: -1, pressure: 0.9 })
  canvas.pointer('pointerup', 43, 25, { buttons: 0, pressure: 0 })
  assert.deepEqual(drawing.marks[0].points, [{ x: 22, y: 18 }, { x: 42, y: 20 }, { x: 43, y: 25 }])
  assert.ok(ink.markSegments(drawing.marks[0]).every(({ width }) => width === 4))
})

test('resetting zoom returns exactly to actual size and keeps the viewport center in place', () => {
  let zoom
  const { board, canvas, drawing } = testBoard({}, { onView: view => { zoom = view.zoom } })
  board.panBy(104, 81)
  board.zoomBy(1.537)
  board.resetZoom()
  assert.equal(zoom, 1)
  canvas.pointer('pointerdown', 400, 300)
  canvas.pointer('pointerup', 400, 300, { buttons: 0 })
  const { x, y } = drawing.marks[0].points[0]
  assert.ok(Math.abs(x - 296) < 1e-9)
  assert.ok(Math.abs(y - 219) < 1e-9)
})

test('ellipse outlines stay smooth when a small hand-drawn circle is zoomed in', () => {
  const radius = 32.5
  const outer = ink.markSegments(line(-radius, -radius, radius, radius, 'ellipse'))
  const deviations = outer.map(({ x1, y1, x2, y2 }) => radius - Math.hypot((x1 + x2) / 2, (y1 + y2) / 2))
  assert.ok(Math.max(...deviations) <= 0.07)
})

test('a barrel-button grab takes over cleanly when pressed with the stylus tip down', () => {
  const { canvas, drawing } = testBoard()
  canvas.pointer('pointerdown', 20, 30)
  canvas.pointer('pointermove', 35, 40, { button: -1 })
  canvas.pointer('pointermove', 35, 40, { button: 2, buttons: 3 })
  canvas.pointer('pointermove', 75, 50, { button: -1, buttons: 3 })
  canvas.pointer('pointermove', 75, 50, { button: 2, buttons: 1 })
  canvas.pointer('pointerup', 75, 50, { buttons: 0 })

  assert.equal(drawing.marks.length, 1)
  assert.deepEqual(drawing.marks[0].points.at(-1), { x: 35, y: 40, pressure: 0.4 })
  canvas.pointer('pointerdown', 75, 50)
  canvas.pointer('pointerup', 75, 50, { buttons: 0 })
  assert.deepEqual(drawing.marks[1].points[0], { x: 35, y: 40, pressure: 0.4 })
})

test('pen and mouse hover show a precise pointer without touching or repainting the drawing', () => {
  const { canvas, drawing, state, board } = testBoard()
  const frames = canvas.calls.length
  canvas.pointer('pointerenter', 41, 73, { button: -1, buttons: 0, pressure: 0 })
  assert.equal(canvas.dataset.cursorVisible, 'true')
  assert.equal(canvas.pointerLayer.hidden, false)
  assert.match(canvas.pointerLayer.style.transform, /41px, 73px/)

  canvas.pointer('pointermove', 164, 205, { button: -1, buttons: 0, pressure: 0 })
  assert.match(canvas.pointerLayer.style.transform, /164px, 205px/)
  assert.equal(canvas.calls.length, frames)
  assert.equal(drawing.marks.length, 0)

  state.mode = 'fixed'
  state.tool = 'rectangle'
  board.render()
  canvas.pointer('pointermove', 5, 10, { pointerType: 'mouse', button: -1, buttons: 0 })
  assert.equal(canvas.dataset.cursorVisible, 'true')
  assert.match(canvas.pointerLayer.style.transform, /5px, 10px/)

  canvas.pointer('pointerleave', 0, 0, { pointerType: 'mouse', button: -1, buttons: 0 })
  assert.equal(canvas.dataset.cursorVisible, 'false')
  assert.equal(canvas.pointerLayer.hidden, true)
})
