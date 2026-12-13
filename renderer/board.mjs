import {
  drawMark, eraseMarks, markGeometry, PAPER_BACKGROUND, PAPER_DOT, PAPER_HEIGHT, PAPER_INK, PAPER_STEP, PAPER_WIDTH, smoothStroke,
} from './drawing.mjs'

export const MIN_ZOOM = 0.125
const MAX_ZOOM = 8
const BUTTON_MASK = [1, 4, 2, 8, 16, 32]
const PAGE_BOUNDS = { left: 0, top: 0, right: PAPER_WIDTH, bottom: PAPER_HEIGHT }
const PAGE_MARGIN = 24

function insidePage({ x, y }) {
  return x >= 0 && x <= PAPER_WIDTH && y >= 0 && y <= PAPER_HEIGHT
}

function makePaperPattern(canvas, ctx, paper) {
  const tile = canvas.ownerDocument.createElement('canvas')
  tile.width = tile.height = PAPER_STEP
  const ink = tile.getContext('2d')
  if (paper === 'dots') {
    ink.fillStyle = PAPER_DOT
    for (const x of [0, PAPER_STEP]) {
      for (const y of [0, PAPER_STEP]) {
        ink.beginPath()
        ink.arc(x, y, 1, 0, Math.PI * 2)
        ink.fill()
      }
    }
  } else {
    ink.fillStyle = PAPER_INK
    ink.fillRect(0, 0, PAPER_STEP, 1)
    if (paper === 'grid') ink.fillRect(0, 1, 1, PAPER_STEP - 1)
  }
  return ctx.createPattern(tile, 'repeat')
}


export function createBoard(canvas, {
  drawing,
  getState,
  onChange = () => {},
  onView = () => {},
  getStylusAction = button => ({ 1: 'click', 2: 'grab', 5: 'erase' })[button],
  onAction = () => {},
}) {
  const ctx = canvas.getContext('2d', { alpha: false })
  const window = canvas.ownerDocument.defaultView
  const patterns = new Map()
  let mode = null
  let zoom = 1
  let offsetX = 0
  let offsetY = 0
  let gesture = null
  let hover = null
  let grabModifier = false
  let frame = null

  function paint() {
    frame = null
    const { width, height } = canvas.getBoundingClientRect()
    const dpi = window?.devicePixelRatio || 1
    const pixelWidth = Math.round(width * dpi)
    const pixelHeight = Math.round(height * dpi)
    if (!pixelWidth || !pixelHeight) return
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight

    const paper = getState().paper
    const visible = {
      left: -offsetX / zoom, top: -offsetY / zoom,
      right: (width - offsetX) / zoom, bottom: (height - offsetY) / zoom,
    }

    ctx.setTransform(dpi, 0, 0, dpi, 0, 0)
    ctx.fillStyle = mode === 'fixed' ? '#efede9' : PAPER_BACKGROUND
    ctx.fillRect(0, 0, width, height)

    ctx.save()
    ctx.translate(offsetX, offsetY)
    ctx.scale(zoom, zoom)
    if (mode === 'fixed') {
      ctx.save()
      ctx.shadowColor = '#34303920'
      ctx.shadowBlur = 14 * dpi
      ctx.shadowOffsetY = 3 * dpi
      ctx.fillStyle = PAPER_BACKGROUND
      ctx.fillRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT)
      ctx.restore()
      ctx.beginPath()
      ctx.rect(0, 0, PAPER_WIDTH, PAPER_HEIGHT)
      ctx.clip()
    }

    if (paper !== 'blank') {
      if (!patterns.has(paper)) patterns.set(paper, makePaperPattern(canvas, ctx, paper))
      ctx.fillStyle = patterns.get(paper)
      const { left, top, right, bottom } = mode === 'fixed' ? PAGE_BOUNDS : visible
      ctx.fillRect(left, top, right - left, bottom - top)
    }
    for (const mark of gesture?.preview ?? drawing.marks) {
      const { bounds, segments } = markGeometry(mark)
      if (bounds.right < visible.left || bounds.left > visible.right || bounds.bottom < visible.top || bounds.top > visible.bottom) continue
      drawMark(ctx, mark, segments)
    }
    if (gesture?.mark) drawMark(ctx, previewMark(gesture))
    if (canvas.dataset.eraserCursor === 'true') {
      const { x, y } = worldPoint(hover)
      const diameter = gesture?.diameter ?? getState().eraserSize
      ctx.beginPath()
      ctx.arc(x, y, diameter / 2, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff80'
      ctx.fill()
      ctx.strokeStyle = '#3e495e'
      ctx.lineWidth = 1.35 / zoom
      ctx.stroke()
    }
    ctx.restore()
  }

  function render() {
    syncMode()
    canvas.dataset.mode = mode
    const tool = gesture?.tool ?? (grabModifier ? 'hand' : getState().tool)
    canvas.dataset.tool = tool
    canvas.dataset.eraserCursor = String(Boolean(tool === 'eraser' && hover && (mode !== 'fixed' || insidePage(worldPoint(hover)))))
    canvas.dataset.grabbing = String(gesture?.tool === 'hand')
    if (frame !== null) return
    if (window?.requestAnimationFrame) frame = window.requestAnimationFrame(paint)
    else paint()
  }

  function screenPoint(event, { left, top } = canvas.getBoundingClientRect()) {
    return { x: event.clientX - left, y: event.clientY - top }
  }

  function worldPoint(point) {
    return { x: (point.x - offsetX) / zoom, y: (point.y - offsetY) / zoom }
  }

  function panBy(dx, dy) {
    offsetX += dx
    offsetY += dy
    render()
  }

  function setZoom(requestedZoom, anchor) {
    const { width, height } = canvas.getBoundingClientRect()
    const position = anchor ?? { x: width / 2, y: height / 2 }
    const world = worldPoint(position)
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, requestedZoom))
    if (!Number.isFinite(nextZoom) || nextZoom === zoom) return
    zoom = nextZoom
    offsetX = position.x - world.x * zoom
    offsetY = position.y - world.y * zoom
    onView({ zoom })
    render()
  }

  function zoomBy(factor, anchor) {
    setZoom(zoom * factor, anchor)
  }

  function resetZoom() {
    setZoom(1)
  }

  function fitBounds({ left, top, right, bottom }) {
    const { width, height } = canvas.getBoundingClientRect()
    const availableWidth = Math.max(1, width - 2 * PAGE_MARGIN)
    const availableHeight = Math.max(1, height - 2 * PAGE_MARGIN)
    zoom = Math.max(MIN_ZOOM, Math.min(1, availableWidth / (right - left), availableHeight / (bottom - top)))
    offsetX = (width - (left + right) * zoom) / 2
    offsetY = (height - (top + bottom) * zoom) / 2
  }

  function resetCoordinates() {
    if (mode === 'fixed') {
      fitBounds(PAGE_BOUNDS)
    } else {
      const { width } = canvas.getBoundingClientRect()
      zoom = 1
      offsetX = Math.max(0, (width - PAPER_WIDTH) / 2)
      offsetY = 0
    }
    onView({ zoom })
  }

  function syncMode() {
    const nextMode = getState().mode
    if (nextMode === mode) return false
    mode = nextMode
    clearGesture()
    resetCoordinates()
    return true
  }

  function resetView() {
    if (!syncMode()) resetCoordinates()
    render()
  }

  function fit() {
    syncMode()
    if (mode === 'fixed') {
      fitBounds(PAGE_BOUNDS)
    } else if (drawing.marks.length) {
      const content = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
      for (const mark of drawing.marks) {
        const { bounds } = markGeometry(mark)
        content.left = Math.min(content.left, bounds.left)
        content.top = Math.min(content.top, bounds.top)
        content.right = Math.max(content.right, bounds.right)
        content.bottom = Math.max(content.bottom, bounds.bottom)
      }
      fitBounds(content)
    } else {
      resetView()
      return
    }
    onView({ zoom })
    render()
  }

  function wheel(event) {
    event.preventDefault()
    if (gesture) return
    const unit = [1, 16, canvas.getBoundingClientRect().height][event.deltaMode] ?? 1
    if (event.ctrlKey || event.metaKey) {
      zoomBy(Math.exp(-event.deltaY * unit * 0.002), screenPoint(event))
    } else if (event.shiftKey && event.deltaX === 0) {
      panBy(-event.deltaY * unit, 0)
    } else {
      panBy(-event.deltaX * unit, -event.deltaY * unit)
    }
  }

  function previewMark({ mark, smoothing }) {
    if (mark.tool !== 'pen') return mark
    return { ...mark, points: smoothStroke(mark.points, smoothing) }
  }

  function capture(event) {
    canvas.setPointerCapture(event.pointerId)
    canvas.focus?.({ preventScroll: true })
  }

  function release(pointerId) {
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
  }

  function pointerDown(event) {
    if (gesture) return
    syncMode()
    const state = getState()
    let tool = grabModifier ? 'hand' : state.tool
    if (event.button !== 0) {
      const action = event.pointerType === 'pen' ? getStylusAction(event.button) : event.button === 1 ? 'grab' : null
      if (!action) return
      event.preventDefault()
      if (action === 'grab') tool = 'hand'
      else if (action === 'erase') tool = 'eraser'
      else if (action !== 'click') {
        onAction(action)
        return
      }
    }
    if (state.penOnly && event.pointerType !== 'pen' && tool !== 'hand') return
    event.preventDefault()
    const position = screenPoint(event)
    const point = worldPoint(position)
    if (mode === 'fixed' && tool !== 'hand' && !insidePage(point)) return
    gesture = { tool, pointerId: event.pointerId, button: event.button, position, smoothing: state.smoothing }
    if (tool === 'eraser') {
      gesture.diameter = state.eraserSize
      gesture.points = [point]
      gesture.preview = eraseMarks(drawing.marks, gesture.points, gesture.diameter)
    } else if (tool !== 'hand') {
      gesture.pressure = tool === 'pen' && event.pointerType === 'pen' && state.pressure !== false
      if (gesture.pressure && event.pressure > 0) point.pressure = event.pressure
      gesture.mark = { tool, color: state.color, size: state.size, points: [point] }
    }
    hover = position
    capture(event)
    render()
  }

  function addPoint(event, position) {
    if (gesture.tool === 'hand') {
      offsetX += position.x - gesture.position.x
      offsetY += position.y - gesture.position.y
      gesture.position = position
      return
    }
    const point = worldPoint(position)
    if (mode === 'fixed') {
      point.x = Math.max(0, Math.min(PAPER_WIDTH, point.x))
      point.y = Math.max(0, Math.min(PAPER_HEIGHT, point.y))
    }
    if (gesture.tool === 'eraser') {
      const previous = gesture.points.at(-1)
      if (previous.x === point.x && previous.y === point.y) return
      gesture.preview = eraseMarks(gesture.preview, [previous, point], gesture.diameter)
      gesture.points.push(point)
      return
    }
    const { mark } = gesture
    const previous = mark.points.at(-1)
    if (gesture.pressure) {
      if (event.pressure > 0) point.pressure = event.pressure
      else if (previous.pressure !== undefined) point.pressure = previous.pressure
    }
    if (previous.x === point.x && previous.y === point.y) return
    if (mark.tool === 'pen') mark.points.push(point)
    else mark.points[1] = point
  }

  function pointerMove(event) {
    if (gesture && gesture.pointerId !== event.pointerId) return
    const rect = canvas.getBoundingClientRect()
    hover = screenPoint(event, rect)
    if (event.pointerType === 'pen' && event.button > 0 && (event.buttons & BUTTON_MASK[event.button])
      && gesture?.button !== event.button) {
      const action = getStylusAction(event.button)
      if (action && action !== 'click' && action !== 'none') {
        finishGesture()
        pointerDown(event)
        return
      }
    }
    if (gesture) {
      if (!(event.buttons & BUTTON_MASK[gesture.button])) {
        pointerUp(event)
        return
      }
      for (const sample of event.getCoalescedEvents?.() ?? []) addPoint(sample, screenPoint(sample, rect))
      addPoint(event, hover)
    }
    if (gesture || canvas.dataset.tool === 'eraser') render()
  }

  function pointerUp(event) {
    if (gesture?.pointerId !== event.pointerId) return
    hover = screenPoint(event)
    addPoint(event, hover)
    finishGesture()
    render()
  }

  function finishGesture() {
    if (!gesture) return
    const finished = gesture
    gesture = null
    release(finished.pointerId)
    if (finished.tool === 'eraser') {
      if (drawing.erase(finished.points, finished.diameter)) onChange()
    } else if (finished.mark && (finished.mark.tool === 'pen' || finished.mark.points.length > 1)) {
      drawing.add(previewMark(finished))
      onChange()
    }
  }

  function clearGesture() {
    if (!gesture) return
    const { pointerId } = gesture
    gesture = null
    release(pointerId)
  }

  function cancelGesture() {
    clearGesture()
    render()
  }

  canvas.addEventListener('pointerdown', pointerDown)
  canvas.addEventListener('pointermove', pointerMove)
  canvas.addEventListener('pointerup', pointerUp)
  canvas.addEventListener('pointercancel', event => {
    if (gesture?.pointerId === event.pointerId) cancelGesture()
  })
  canvas.addEventListener('lostpointercapture', event => {
    if (gesture?.pointerId === event.pointerId) cancelGesture()
  })
  canvas.addEventListener('pointerleave', () => {
    hover = null
    render()
  })
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('wheel', wheel, { passive: false })
  const resize = window?.ResizeObserver ? new window.ResizeObserver(render) : null
  resize?.observe(canvas)
  resetView()

  return {
    render,
    cancelGesture,
    panBy,
    zoomBy,
    resetZoom,
    resetView,
    fit,
    setGrabModifier(active) {
      grabModifier = active
      render()
    },
  }
}
