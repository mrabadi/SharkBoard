import assert from 'node:assert/strict'
import test from 'node:test'
import * as ink from '../renderer/drawing.mjs'

function line(x1, y1, x2, y2, tool = 'line') {
  return { tool, color: '#345678', size: 4, points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }
}

test('partial erasing keeps a pressure stroke and clips only the swept area', () => {
  const drawing = ink.createDrawing()
  const stroke = line(0, 20, 100, 20, 'pen')
  stroke.points[0].pressure = 0.2
  stroke.points[1].pressure = 0.8
  const unrelated = line(0, 80, 100, 80)
  const sweep = [{ x: 50, y: 10 }, { x: 50, y: 30 }]
  drawing.reset([stroke, unrelated])
  const original = drawing.marks

  assert.equal(drawing.rub(sweep, 10), true)
  assert.equal(drawing.marks.length, 2)
  const [cut, untouched] = drawing.marks
  assert.equal(cut.points, stroke.points)
  assert.equal(untouched, unrelated)
  assert.deepEqual(ink.markSegments(cut), ink.markSegments(stroke))
  assert.deepEqual(cut.erasures, [{ size: 10, points: sweep }])

  const calls = []
  const ctx = new Proxy({}, {
    get: (context, method) => context[method] ?? ((...args) => calls.push([method, ...args])),
  })
  ink.drawMark(ctx, cut)
  assert.deepEqual(calls.filter(([method]) => method === 'clip'), [['clip', 'evenodd']])
  assert.deepEqual(calls.filter(([method]) => method === 'arc').map(([, x, y, radius]) => [x, y, radius]), [
    [50, 30, 5], [50, 10, 5],
  ])
  assert.ok(calls.findIndex(([method]) => method === 'clip') < calls.findIndex(([method]) => method === 'stroke'))
  assert.ok(calls.findIndex(([method]) => method === 'stroke') < calls.findIndex(([method]) => method === 'restore'))

  assert.equal(drawing.undo(), true)
  assert.equal(drawing.marks, original)
  assert.equal(drawing.redo(), true)
  assert.equal(drawing.marks[0], cut)
})

test('erasing an empty gap is a no-op, while Delete still selects the visible shape', () => {
  const drawing = ink.createDrawing()
  const rectangle = line(10, 20, 110, 90, 'rectangle')
  const inGap = [{ x: 45, y: 20 }]
  drawing.reset([rectangle])
  assert.equal(drawing.rub(inGap, 18), true)
  const partiallyErased = drawing.marks
  assert.equal(drawing.rub(inGap, 8), false)
  assert.equal(drawing.rub([{ x: 62, y: 50 }], 8), false)
  assert.equal(drawing.erase(inGap, 8), false)
  assert.equal(drawing.marks, partiallyErased)
  assert.equal(drawing.erase([{ x: 85, y: 20 }], 8), true)
  assert.deepEqual(drawing.marks, [])
  assert.equal(drawing.undo(), true)
  assert.equal(drawing.marks, partiallyErased)
  assert.equal(drawing.undo(), true)
  assert.equal(drawing.marks[0], rectangle)
  assert.equal(drawing.canUndo, false)
})

test('a fully covered dot is removed as part of the same undoable swipe', () => {
  const drawing = ink.createDrawing()
  const dot = line(15, 20, 15, 20, 'pen')
  const untouched = line(0, 70, 100, 70)
  drawing.reset([dot, untouched])
  assert.equal(drawing.rub([{ x: 5, y: 20 }, { x: 30, y: 20 }], 8), true)
  assert.deepEqual(drawing.marks, [untouched])
  drawing.undo()
  assert.deepEqual(drawing.marks, [dot, untouched])
})

test('a continuous brush swipe stores only the connected samples near each mark', () => {
  const stroke = line(0, 20, 100, 20)
  const distant = line(1000, 20, 1100, 20)
  const points = [0, 10, 20, 30, 40, 50].map(y => ({ x: 50, y }))
  const [cut, unaffected] = ink.rubMarks([stroke, distant], points, 6)
  assert.deepEqual(cut.erasures, [{ size: 6, points: points.slice(1, 4) }])
  assert.deepEqual(ink.erasureSegments(cut), [
    { x1: 50, y1: 10, x2: 50, y2: 20, width: 6 },
    { x1: 50, y1: 20, x2: 50, y2: 30, width: 6 },
  ])
  assert.equal(unaffected, distant)
})
