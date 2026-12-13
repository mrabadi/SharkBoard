import {
  drawMark, eraseMarks, markGeometry, PAPER_BACKGROUND, PAPER_DOT, PAPER_HEIGHT, PAPER_INK, PAPER_STEP, PAPER_WIDTH, rubMarks, smoothStroke,
} from './drawing.mjs'

export const MIN_ZOOM = 0.125
const MAX_ZOOM = 8
const MAX_RASTER_SCALE = 2
const RASTER_PIXEL_BUDGET = 4_500_000
const BUTTON_MASK = [1, 4, 2, 8, 16, 32]
const PAGE_BOUNDS = { left: 0, top: 0, right: PAPER_WIDTH, bottom: PAPER_HEIGHT }
const PAGE_MARGIN = 24
const GRAB_RELEASE_MS = 160
const DELIBERATE_MOVE_PX = 4
const DELETE_DIAMETER_PX = 8
const SHAPE_TOOLS = ['line', 'arrow', 'rectangle', 'ellipse']
const EIGHT_WAY_DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
const STYLUS_BUTTONS = [1, 2, 5]
const CURSOR_INK = '#25232a'
const CURSOR_DOT_RADIUS = 2
const OPEN_HAND_PATH = 'M7.8 13.5V6.7a1.35 1.35 0 0 1 2.7 0v3h.65V4.8a1.35 1.35 0 0 1 2.7 0v4.9h.65V6a1.35 1.35 0 0 1 2.7 0v5h.65V8.6a1.35 1.35 0 0 1 2.7 0v5.9c0 4-2.5 6.5-6.3 6.5h-1.5c-2.3 0-4.1-.9-5.3-2.7l-3.6-5.2a1.4 1.4 0 0 1 2.15-1.79z'
const CLOSED_HAND_PATH = 'M6.6 12V8.8a1.55 1.55 0 0 1 3.1 0V7.4a1.55 1.55 0 0 1 3.1 0v-.6a1.55 1.55 0 0 1 3.1 0v1.1a1.55 1.55 0 0 1 3.1 0v6.7c0 3.7-2.1 5.9-5.8 5.9h-1.7c-2.5 0-4.2-1.1-5.25-3L4.8 15c-.57-1.05-.4-2 .4-2.6z'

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

function createPointer(canvas) {
  const pointer = canvas.ownerDocument.createElement('canvas')
  pointer.dataset.boardPointer = ''
  pointer.setAttribute('aria-hidden', 'true')
  pointer.hidden = true
  Object.assign(pointer.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' })
  canvas.after(pointer)
  return pointer
}

function drawPointer(pointer, kind, radius, dpi) {
  const side = Math.max(32, Math.ceil(2 * (radius + 4)))
  const center = side / 2
  pointer.width = pointer.height = Math.round(side * dpi)
  pointer.style.width = pointer.style.height = `${side}px`
  pointer.dataset.kind = kind
  const ctx = pointer.getContext('2d')
  ctx.setTransform(dpi, 0, 0, dpi, center * dpi, center * dpi)
  ctx.lineCap = ctx.lineJoin = 'round'
  if (kind === 'open-hand' || kind === 'closed-hand') {
    const closed = kind === 'closed-hand'
    const Path = pointer.ownerDocument.defaultView.Path2D
    const hand = new Path(closed ? CLOSED_HAND_PATH : OPEN_HAND_PATH)
    ctx.translate(-12, -12)
    ctx.lineWidth = 3.5
    ctx.strokeStyle = '#fff'
    ctx.stroke(hand)
    ctx.fillStyle = '#fff'
    ctx.fill(hand)
    ctx.lineWidth = 1.6
    ctx.strokeStyle = CURSOR_INK
    ctx.stroke(hand)
    if (closed) {
      ctx.beginPath()
      ctx.moveTo(6.3, 12.3)
      ctx.quadraticCurveTo(8.7, 9.6, 10.6, 11.7)
      ctx.lineTo(12.5, 13.5)
      ctx.stroke()
    }
    return
  }

  if (kind === 'eraser' || kind === 'delete') {
    ctx.beginPath()
    if (kind === 'delete') {
      ctx.moveTo(-radius, -radius)
      ctx.lineTo(radius, radius)
      ctx.moveTo(-radius, radius)
      ctx.lineTo(radius, -radius)
    } else {
      ctx.arc(0, 0, radius, 0, 2 * Math.PI)
    }
    ctx.lineWidth = 3.5
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.lineWidth = 1.65
    ctx.strokeStyle = CURSOR_INK
    ctx.stroke()
    if (kind === 'delete') return
  }

  ctx.beginPath()
  ctx.arc(0, 0, CURSOR_DOT_RADIUS, 0, 2 * Math.PI)
  ctx.fillStyle = CURSOR_INK
  ctx.fill()
  ctx.lineWidth = 1.3
  ctx.strokeStyle = '#fff'
  ctx.stroke()
}

export function createBoard(canvas, {
  drawing,
  getState,
  onChange = () => {},
  onView = () => {},
  getStylusAction = button => ({ 1: 'constrain', 2: 'grab', 5: 'erase' })[button],
  onAction = () => {},
}) {
  const ctx = canvas.getContext('2d', { alpha: false })
  const window = canvas.ownerDocument.defaultView
  const pointer = createPointer(canvas)
  const raster = canvas.ownerDocument.createElement('canvas')
  const rasterContext = raster.getContext('2d', { alpha: false })
  let rasterView = null
  let rasterMarks = []
  let pointerAppearance = null
  const patterns = new Map()
  let mode = null
  let zoom = 1
  let offsetX = 0
  let offsetY = 0
  let gesture = null
  let hover = null
  let grabModifier = false
  let constrainModifier = false
  let penPointerId = null
  let penButtons = 0
  let penGrabEndedAt = -Infinity
  let penTipMustLift = null
  let frame = null

  function setWorldTransform(context, dpi) {
    context.setTransform(dpi * zoom, 0, 0, dpi * zoom, dpi * offsetX, dpi * offsetY)
  }

  function clipFixedPage(context) {
    if (mode !== 'fixed') return
    context.beginPath()
    context.rect(0, 0, PAPER_WIDTH, PAPER_HEIGHT)
    context.clip()
  }

  function paintPaper(paper, visible, dpi) {
    rasterContext.setTransform(1, 0, 0, 1, 0, 0)
    rasterContext.fillStyle = mode === 'fixed' ? '#efede9' : PAPER_BACKGROUND
    rasterContext.fillRect(0, 0, raster.width, raster.height)

    setWorldTransform(rasterContext, dpi)
    if (mode === 'fixed') {
      rasterContext.save()
      rasterContext.shadowColor = '#34303920'
      rasterContext.shadowBlur = 14 * dpi
      rasterContext.shadowOffsetY = 3 * dpi
      rasterContext.fillStyle = PAPER_BACKGROUND
      rasterContext.fillRect(0, 0, PAPER_WIDTH, PAPER_HEIGHT)
      rasterContext.restore()
    }

    if (paper !== 'blank') {
      if (!patterns.has(paper)) patterns.set(paper, makePaperPattern(canvas, rasterContext, paper))
      rasterContext.fillStyle = patterns.get(paper)
      const { left, top, right, bottom } = mode === 'fixed' ? PAGE_BOUNDS : visible
      rasterContext.fillRect(left, top, right - left, bottom - top)
    }
  }

  function updateRaster(marks, pixelWidth, pixelHeight, dpi, paper) {
    const view = `${pixelWidth}/${pixelHeight}/${dpi}/${mode}/${paper}/${zoom}/${offsetX}/${offsetY}`
    const sameView = view === rasterView
    if (sameView && marks === rasterMarks) return

    // With an unchanged camera, committed marks keep their order and can be extended in place.
    const appendOnly = sameView && marks.length >= rasterMarks.length
      && rasterMarks.every((mark, index) => mark === marks[index])
    const first = appendOnly ? rasterMarks.length : 0
    rasterView = view
    rasterMarks = marks
    if (appendOnly && first === marks.length) return

    const visible = {
      left: -offsetX / zoom, top: -offsetY / zoom,
      right: (pixelWidth / dpi - offsetX) / zoom, bottom: (pixelHeight / dpi - offsetY) / zoom,
    }

    if (!appendOnly) {
      if (raster.width !== pixelWidth) raster.width = pixelWidth
      if (raster.height !== pixelHeight) raster.height = pixelHeight
      paintPaper(paper, visible, dpi)
    }

    rasterContext.save()
    setWorldTransform(rasterContext, dpi)
    clipFixedPage(rasterContext)
    for (let index = first; index < marks.length; index++) {
      const mark = marks[index]
      const { bounds, segments } = markGeometry(mark)
      if (bounds.right < visible.left || bounds.left > visible.right || bounds.bottom < visible.top || bounds.top > visible.bottom) continue
      drawMark(rasterContext, mark, segments)
    }
    rasterContext.restore()
  }

  function paint() {
    frame = null
    const { width, height } = canvas.getBoundingClientRect()
    if (!(width > 0 && height > 0)) return
    const deviceScale = window?.devicePixelRatio || 1
    const budgetScale = Math.sqrt(RASTER_PIXEL_BUDGET / (width * height))
    const dpi = Math.max(deviceScale, Math.min(MAX_RASTER_SCALE, budgetScale))
    const pixelWidth = Math.max(Math.round(width * deviceScale), Math.floor(width * dpi))
    const pixelHeight = Math.max(Math.round(height * deviceScale), Math.floor(height * dpi))
    if (!pixelWidth || !pixelHeight) return
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight

    updateRaster(gesture?.preview ?? drawing.marks, pixelWidth, pixelHeight, dpi, getState().paper)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(raster, 0, 0)

    if (gesture?.mark && !gesture.waitForTravel) {
      ctx.save()
      setWorldTransform(ctx, dpi)
      clipFixedPage(ctx)
      drawMark(ctx, previewMark(gesture))
      ctx.restore()
    }
  }

  function updatePointer(rect = canvas.getBoundingClientRect()) {
    const tool = canvas.dataset.tool
    const point = hover ? screenPoint(hover, rect) : null
    const visible = Boolean(point && point.x >= 0 && point.y >= 0 && point.x < rect.width && point.y < rect.height)
    const eraser = visible && tool === 'eraser' && (mode !== 'fixed' || insidePage(worldPoint(point)))
    canvas.dataset.cursorVisible = String(visible)
    canvas.dataset.eraserCursor = String(eraser)
    pointer.hidden = !visible
    if (!visible) return

    const kind = eraser ? 'eraser' : tool === 'delete' ? 'delete' : tool === 'hand' ? (gesture ? 'closed-hand' : 'open-hand') : 'dot'
    const radius = eraser ? (gesture?.diameter ?? getState().eraserSize) * zoom / 2
      : kind === 'delete' ? DELETE_DIAMETER_PX / 2 : CURSOR_DOT_RADIUS
    const dpi = window?.devicePixelRatio || 1
    const appearance = `${kind}/${radius}/${dpi}`
    if (appearance !== pointerAppearance) {
      drawPointer(pointer, kind, radius, dpi)
      pointerAppearance = appearance
    }
    pointer.style.transform = `translate(${point.x}px, ${point.y}px) translate(-50%, -50%)`
  }

  function trackHover(event) {
    hover = event.pointerType === 'touch' ? null : event
  }

  function clearHover() {
    hover = null
    updatePointer()
  }

  function render() {
    syncMode()
    canvas.dataset.mode = mode
    const tool = gesture?.tool ?? (grabModifier ? 'hand' : getState().tool)
    canvas.dataset.tool = tool
    canvas.dataset.grabbing = String(gesture?.tool === 'hand')
    updatePointer()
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

  function stylusConstrain(buttons) {
    return STYLUS_BUTTONS.some(button => (buttons & BUTTON_MASK[button]) && getStylusAction(button) === 'constrain')
  }

  function previewMark({ mark, smoothing, pointerType, pointerId }) {
    if (mark.tool === 'pen') return { ...mark, points: smoothStroke(mark.points, smoothing) }
    const [start, target] = mark.points
    if (!target) return mark
    const constrained = constrainModifier || (pointerType === 'pen' && pointerId === penPointerId && stylusConstrain(penButtons))
    if (!constrained) return mark

    const dx = target.x - start.x
    const dy = target.y - start.y
    if (mark.tool === 'rectangle' || mark.tool === 'ellipse') {
      const span = Math.max(Math.abs(dx), Math.abs(dy))
      const x = start.x + (dx < 0 ? -span : span)
      const y = start.y + (dy < 0 ? -span : span)
      return { ...mark, points: [start, { x, y }] }
    }

    const angle = Math.atan2(dy, dx)
    const octant = (Math.round(angle / (Math.PI / 4)) + 8) % 8
    const [horizontal, vertical] = EIGHT_WAY_DIRECTIONS[octant]
    const span = Math.hypot(dx, dy) / Math.hypot(horizontal, vertical)
    return { ...mark, points: [start, { x: start.x + horizontal * span, y: start.y + vertical * span }] }
  }

  function capture(event) {
    canvas.setPointerCapture(event.pointerId)
    canvas.focus?.({ preventScroll: true })
  }

  function release(pointerId) {
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
  }

  function trackTipLift(event) {
    if (event.pointerId === penTipMustLift && !(event.buttons & BUTTON_MASK[0])) penTipMustLift = null
  }

  function trackPenButtons(event) {
    if (event.pointerType !== 'pen') return 0
    const previous = penPointerId === event.pointerId ? penButtons : 0
    penPointerId = event.pointerId
    penButtons = event.buttons
    return previous
  }

  function pointerDown(event, button = event.button) {
    if (gesture && gesture.pointerId !== event.pointerId) return
    trackPenButtons(event)
    if (gesture) {
      if (event.pointerType === 'pen' && getStylusAction(button) === 'constrain') render()
      return
    }
    syncMode()
    const state = getState()
    let tool = grabModifier ? 'hand' : state.tool
    if (button !== 0) {
      const action = event.pointerType === 'pen' ? getStylusAction(button) : button === 1 ? 'grab' : null
      if (!action) return
      event.preventDefault()
      if (action === 'grab') tool = 'hand'
      else if (action === 'constrain') return
      else if (action === 'erase') tool = 'eraser'
      else if (action === 'delete') tool = 'delete'
      else if (action !== 'click') {
        onAction(action)
        return
      }
    }
    if (state.penOnly && event.pointerType !== 'pen' && tool !== 'hand') return
    if (tool !== 'hand' && event.pointerType === 'pen' && event.pointerId === penTipMustLift) return
    event.preventDefault()
    const position = screenPoint(event)
    const point = worldPoint(position)
    if (mode === 'fixed' && tool !== 'hand' && !insidePage(point)) return
    gesture = {
      tool, pointerId: event.pointerId, pointerType: event.pointerType, button, position, smoothing: state.smoothing,
      spaceGrab: tool === 'hand' && state.tool !== 'hand' && grabModifier && button === 0,
      // Some tablet drivers emit a fresh tip contact as the grab button is released.
      waitForTravel: tool !== 'hand' && event.pointerType === 'pen' && event.timeStamp - penGrabEndedAt < GRAB_RELEASE_MS,
    }
    if (tool === 'eraser' || tool === 'delete') {
      gesture.scrub = tool === 'eraser' ? rubMarks : eraseMarks
      gesture.diameter = tool === 'eraser' ? state.eraserSize : DELETE_DIAMETER_PX / zoom
      gesture.points = [point]
      gesture.preview = gesture.waitForTravel ? drawing.marks : gesture.scrub(drawing.marks, gesture.points, gesture.diameter)
    } else if (tool !== 'hand') {
      gesture.pressure = tool === 'pen' && event.pointerType === 'pen' && state.pressure !== false
      if (gesture.pressure && event.pressure > 0) point.pressure = event.pressure
      gesture.mark = { tool, color: state.color, size: state.size, points: [point] }
    }
    trackHover(event)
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
    gesture.moved ||= Math.hypot(position.x - gesture.position.x, position.y - gesture.position.y) >= DELIBERATE_MOVE_PX
    if (gesture.waitForTravel) {
      if (!gesture.moved) return
      gesture.waitForTravel = false
    }
    if (mode === 'fixed') {
      point.x = Math.max(0, Math.min(PAPER_WIDTH, point.x))
      point.y = Math.max(0, Math.min(PAPER_HEIGHT, point.y))
    }
    if (gesture.scrub) {
      const previous = gesture.points.at(-1)
      if (previous.x === point.x && previous.y === point.y) return
      gesture.preview = gesture.scrub(gesture.preview, [previous, point], gesture.diameter)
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
    trackTipLift(event)
    const previousPenButtons = trackPenButtons(event)
    const rect = canvas.getBoundingClientRect()
    const position = screenPoint(event, rect)
    trackHover(event)
    // Chording the nib after a barrel press can arrive as a move instead of a down event.
    if (!gesture && event.pointerType === 'pen' && !(previousPenButtons & BUTTON_MASK[0])
      && (event.buttons & BUTTON_MASK[0]) && stylusConstrain(event.buttons)) {
      pointerDown(event, 0)
      return
    }
    if (event.pointerType === 'pen' && event.button > 0 && (event.buttons & BUTTON_MASK[event.button])
      && gesture?.button !== event.button) {
      const action = getStylusAction(event.button)
      const keepInking = action === 'pen' && gesture?.mark?.tool === 'pen'
      if (!keepInking && action && action !== 'click' && action !== 'none' && action !== 'constrain') {
        if (action === 'grab' && gesture?.mark && !gesture.moved) clearGesture()
        else finishGesture(event.timeStamp, event.buttons)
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
      addPoint(event, position)
    }
    if (gesture) render()
    else updatePointer(rect)
  }

  function pointerUp(event) {
    if (gesture && gesture.pointerId !== event.pointerId) return
    trackPenButtons(event)
    trackTipLift(event)
    if (!gesture) return
    trackHover(event)
    addPoint(event, screenPoint(event))
    if (!(event.buttons & BUTTON_MASK[gesture.button])) finishGesture(event.timeStamp, event.buttons)
    render()
  }

  function finishGesture(timeStamp, buttons) {
    if (!gesture) return
    const finished = gesture
    gesture = null
    release(finished.pointerId)
    if (finished.tool === 'hand' && finished.pointerType === 'pen') {
      penGrabEndedAt = timeStamp
      penTipMustLift = buttons & BUTTON_MASK[0] ? finished.pointerId : null
    }
    if (finished.waitForTravel) return
    if (finished.scrub) {
      const changed = finished.tool === 'eraser'
        ? drawing.rub(finished.points, finished.diameter)
        : drawing.erase(finished.points, finished.diameter)
      if (changed) onChange()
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
    trackPenButtons(event)
    trackTipLift(event)
    if (hover?.pointerId === event.pointerId) clearHover()
    if (gesture?.pointerId === event.pointerId) cancelGesture()
  })
  canvas.addEventListener('lostpointercapture', event => {
    if (gesture?.pointerId === event.pointerId) cancelGesture()
  })
  canvas.addEventListener('pointerenter', event => {
    trackPenButtons(event)
    trackTipLift(event)
    trackHover(event)
    updatePointer()
  })
  canvas.addEventListener('pointerleave', clearHover)
  window?.addEventListener?.('blur', clearHover)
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
    setConstrainModifier(active) {
      if (constrainModifier === active) return
      constrainModifier = active
      if (SHAPE_TOOLS.includes(gesture?.tool)) render()
    },
    setGrabModifier(active) {
      grabModifier = active
      if (!active && gesture?.spaceGrab) {
        finishGesture(window?.performance?.now() ?? performance.now(), BUTTON_MASK[0])
      }
      render()
    },
  }
}
