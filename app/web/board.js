import { restoreLayerStacks } from "./layer-picker.js"
import { imageMatrix, layerBounds, layerMatrix, normalizedAngle, resizedLayer } from "./layer-geometry.js"

export const mac = /Mac|iPhone|iPad/.test(navigator.platform)

// All geometry is in document pixels. The camera only affects the viewport.
export const uid = () =>
  [...crypto.getRandomValues(new Uint32Array(4))]
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("")
const clamp = (n, low, high) => Math.max(low, Math.min(n, high))
const contains = (a, p) => p.x >= a.x && p.x <= a.x + a.w && p.y >= a.y && p.y <= a.y + a.h
const encloses = (a, b) => contains(a, b) && contains(a, { x: b.x + b.w, y: b.y + b.h })
const intersects = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
const applyMatrix = (ctx, { a, b, c, d, e, f }) => ctx.transform(a, b, c, d, e, f)
const degrees = 180 / Math.PI
export function bounds(items) {
  if (!items.length) return null
  const boxes = items.map(layerBounds)
  const x = Math.min(...boxes.map((o) => o.x)),
    y = Math.min(...boxes.map((o) => o.y))
  return {
    x,
    y,
    w: Math.max(...boxes.map((o) => o.x + o.w)) - x,
    h: Math.max(...boxes.map((o) => o.y + o.h)) - y,
  }
}
export function newDocument() {
  return { objects: [], frames: [], settings: { count: 6, resolution: 512, plan: "" } }
}

export class Board {
  constructor(element, callbacks) {
    this.el = element
    this.ctx = element.getContext("2d")
    this.events = callbacks
    this.images = new Map()
    this.doc = newDocument()
    this.selected = []
    this.frame = null
    this.camera = { x: 0, y: 0, z: 1 }
    this.space = false
    this.last = null
    this.progress = new Map()
    this.touchHandles = matchMedia("(pointer: coarse)")
    this.refreshTheme()
    this.bind()
    new ResizeObserver(() => this.resize()).observe(element)
  }
  // Canvas colours come from the CSS theme tokens (--canvas-*). Call again after a theme change.
  refreshTheme() {
    const css = getComputedStyle(document.documentElement)
    const token = (name, fallback) => css.getPropertyValue(name).trim() || fallback
    this.theme = {
      dot: token("--canvas-dot", "#d7d5ce"),
      frame: token("--canvas-frame", "#ffffff99"),
      frameLine: token("--canvas-frame-line", "#999a96"),
      label: token("--canvas-label", "#575952"),
      empty: token("--canvas-empty", "#e6e5e0"),
      handle: token("--canvas-handle", "#ffffff"),
      accent: token("--canvas-accent", "#3159e7"),
      tag: token("--canvas-tag", "#294bce"),
      surface: token("--surface", "#ffffff"),
    }
  }
  async image(src, mask = false) {
    if (
      !src.startsWith("/") ||
      src.startsWith("//") ||
      new URL(src, location.href).origin !== location.origin
    )
      throw new Error("This image does not belong to this studio.")
    let item = this.images.get(src)
    if (!item) {
      const im = new Image()
      im.src = src
      item = { im, promise: im.decode() }
      this.images.set(src, item)
    }
    try {
      await item.promise
    } catch {
      if (this.images.get(src) === item) this.images.delete(src)
      throw new Error("Could not open the saved image.")
    }
    if (mask && !item.alpha) {
      const w = item.im.naturalWidth,
        h = item.im.naturalHeight
      const c = document.createElement("canvas")
      c.width = w
      c.height = h
      const ctx = c.getContext("2d", { willReadFrequently: true })
      ctx.drawImage(item.im, 0, 0)
      const pixels = ctx.getImageData(0, 0, w, h).data,
        alpha = new Uint8Array(w * h)
      let l = w,
        t = h,
        r = -1,
        b = -1
      for (let i = 0; i < alpha.length; i++) {
        const a = pixels[i * 4 + 3]
        alpha[i] = a
        if (a < 24) continue
        const x = i % w,
          y = Math.floor(i / w)
        l = Math.min(l, x)
        r = Math.max(r, x)
        t = Math.min(t, y)
        b = Math.max(b, y)
      }
      l = Math.max(0, l - 3)
      t = Math.max(0, t - 3)
      r = Math.min(w, r + 4)
      b = Math.min(h, b + 4)
      item.box = r > l && b > t ? [l, t, r - l, b - t] : [0, 0, w, h]
      item.alpha = alpha
    }
    return item
  }
  async load(doc) {
    restoreLayerStacks(doc.objects)
    this.doc = doc
    this.selected = []
    this.frame = null
    this.last = null
    this.drag = null
    this.hovered = this.pickedLayer = null
    this.focused = null
    this.images.clear()
    this.progress.clear()
    this.fit(doc.view ? null : bounds(doc.objects))
    if (
      doc.view &&
      (!doc.viewport ||
        (Math.abs(doc.viewport.w - this.el.clientWidth) < 80 &&
          Math.abs(doc.viewport.h - this.el.clientHeight) < 100))
    )
      this.camera = { ...doc.view }
    else this.fit(bounds([...doc.objects, ...doc.frames]))
    this.draw()
    const failed = await Promise.allSettled(doc.objects.map((o) => this.image(o.src, !!o.crop)))
    this.draw()
    if (failed.some((x) => x.status === "rejected"))
      this.events.status("A saved image is unavailable.", true)
  }
  get currentFrame() {
    return this.doc.frames.find((f) => f.id === this.frame)
  }
  members(frame) {
    return this.doc.objects.filter((o) =>
      frame.members ? frame.members.includes(o.id) : encloses(frame, layerBounds(o)),
    )
  }
  settle(items) {
    for (const f of this.doc.frames) {
      const ids = new Set(this.members(f).map((o) => o.id))
      for (const o of items) {
        if (contains(f, { x: o.x + o.w / 2, y: o.y + o.h / 2 })) ids.add(o.id)
        else if (!intersects(f, layerBounds(o))) ids.delete(o.id)
      }
      f.members = [...ids]
    }
  }
  get items() {
    return this.doc.objects.filter((o) => this.selected.includes(o.id))
  }
  get selection() {
    return this.currentFrame || bounds(this.items)
  }
  groupAt(p) {
    const b = !this.frame && this.selected.length > 1 && this.selection
    return !!b && contains(b, p)
  }
  get transformItem() {
    if (this.frame || this.selected.length !== 1) return null
    return this.doc.objects.find((o) => o.id === this.selected[0] && !o.pending) || null
  }
  get transformPreview() {
    const drag = this.drag?.transform
    return drag && { ...drag.item, ...drag.values }
  }
  changeTransform(item, values) {
    if (!item || item !== this.transformItem ||
        Object.entries(values).every(([key, value]) => value === (item[key] ?? 0))) return
    this.events.checkpoint()
    Object.assign(item, values)
    this.settle([item])
    this.events.changed()
  }
  select(ids = [], frame = null) {
    this.hovered = this.pickedLayer = null
    this.selected = ids
    this.frame = frame
    this.draw()
  }
  toggleSelection(id) {
    this.select(this.selected.includes(id)
      ? this.selected.filter((selected) => selected !== id)
      : [...this.selected, id])
  }
  selectionModifier(e) {
    return mac ? e.metaKey : e.ctrlKey
  }
  secondaryClick(e) {
    return e.button === 2 || (mac && e.ctrlKey && e.button === 0)
  }
  // The top bar covers the canvas edge; `insetTop` keeps fitted content below it.
  fit(b, bottomInset = 0) {
    const w = this.el.clientWidth,
      t = this.insetTop || 0,
      available = this.el.clientHeight - t,
      h = available - Math.min(bottomInset, available / 2)
    if (!b) {
      this.camera = { x: w / 2, y: t + h / 2, z: 1 }
      return
    }
    const pad = Math.min(w * 0.07, 64),
      z = clamp(
        Math.min(
          (w - pad * 2) / Math.max(b.w, 1),
          (h - Math.min(150, h * 0.28)) / Math.max(b.h, 1),
        ),
        0.015,
        4,
      )
    this.camera = { z, x: (w - b.w * z) / 2 - b.x * z, y: t + (h - b.h * z) / 2 - b.y * z - 10 }
  }
  // Centre of the visible canvas below the top bar, in screen coordinates.
  viewCenter() {
    const t = this.insetTop || 0
    return { x: this.el.clientWidth / 2, y: t + (this.el.clientHeight - t) / 2 }
  }
  screen(p) {
    const { x, y, z } = this.camera
    return { x: p.x * z + x, y: p.y * z + y }
  }
  world(p) {
    const { x, y, z } = this.camera
    return { x: (p.x - x) / z, y: (p.y - y) / z }
  }
  center() {
    return this.world(this.viewCenter())
  }
  resize() {
    const r = Math.min(devicePixelRatio || 1, 2),
      w = this.el.clientWidth,
      h = this.el.clientHeight
    if (this.size) {
      this.camera.x += (w - this.size.w) / 2
      this.camera.y += (h - this.size.h) / 2
    }
    this.size = { w, h }
    this.el.width = Math.round(w * r)
    this.el.height = Math.round(h * r)
    this.draw()
  }
  reveal(ids) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    this.revealing = { ids: new Set(ids), since: performance.now() }
    const tick = () => {
      if (!this.revealing) return
      if (performance.now() - this.revealing.since >= 440) this.revealing = null
      this.draw()
      if (this.revealing) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  paint(ctx, o, x, y, scale) {
    const im = this.images.get(o.src)?.im
    ctx.save()
    applyMatrix(ctx, imageMatrix(o, x, y, scale))
    if (!im?.complete || !im.naturalWidth) {
      ctx.fillStyle = this.theme.empty
      ctx.fillRect(0, 0, o.w, o.h)
    } else {
      const crop = o.crop || [0, 0, im.naturalWidth, im.naturalHeight]
      ctx.drawImage(im, ...crop, 0, 0, o.w, o.h)
    }
    ctx.restore()
  }
  outline(o) {
    const item = this.images.get(o.src)
    if (!item?.alpha) return false
    const [x, y, w, h] = o.crop, stride = item.im.naturalWidth
    if (!item.edge) {
      // Trace each continuous run of mask edges once, in source-image pixels.
      const path = new Path2D()
      const solid = (col, row) => col >= 0 && row >= 0 && col < stride &&
        row < item.im.naturalHeight && item.alpha[row * stride + col] > 32
      for (let row = y; row <= y + h; row++) {
        let start = -1
        for (let col = x; col <= x + w; col++) {
          const edge = col < x + w && solid(col, row - 1) !== solid(col, row)
          if (edge && start < 0) start = col
          if (!edge && start >= 0) {
            path.moveTo(start, row)
            path.lineTo(col, row)
            start = -1
          }
        }
      }
      for (let col = x; col <= x + w; col++) {
        let start = -1
        for (let row = y; row <= y + h; row++) {
          const edge = row < y + h && solid(col - 1, row) !== solid(col, row)
          if (edge && start < 0) start = row
          if (!edge && start >= 0) {
            path.moveTo(col, start)
            path.lineTo(col, row)
            start = -1
          }
        }
      }
      item.edge = path
    }
    const p = this.screen(o), z = this.camera.z, sx = o.w / w, sy = o.h / h
    const ctx = this.ctx
    ctx.save()
    applyMatrix(ctx, imageMatrix(o, p.x, p.y, z))
    ctx.scale(sx, sy)
    ctx.translate(-x, -y)
    ctx.lineWidth = 2 / (z * Math.sqrt(sx * sy))
    ctx.lineCap = "round"
    ctx.strokeStyle = this.theme.accent
    ctx.stroke(item.edge)
    ctx.restore()
    return true
  }
  outlineLayer(o) {
    if (o.crop && this.outline(o)) return
    const p = this.screen(o), z = this.camera.z, ctx = this.ctx
    ctx.save()
    applyMatrix(ctx, layerMatrix(o, p.x, p.y, z))
    ctx.strokeStyle = this.theme.accent
    ctx.lineWidth = 1 / z
    ctx.strokeRect(0, 0, o.w, o.h)
    ctx.restore()
  }
  transformHandles(o) {
    const matrix = layerMatrix(o)
    const point = (x, y) => this.screen(matrix.transformPoint({ x, y }))
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const angle = Math.atan2(sy, sx) * degrees + (o.angle || 0)
      const cursor = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"]
      return { ...point(sx < 0 ? 0 : o.w, sy < 0 ? 0 : o.h), sx, sy,
        cursor: cursor[((Math.round(angle / 45) % 4) + 4) % 4] }
    })
    const z = this.camera.z, offset = (this.touchHandles.matches ? 38 : 29) / z
    const spots = [
      [o.w / 2, -offset, o.w / 2, 0],
      [o.w + offset, o.h / 2, o.w, o.h / 2],
      [-offset, o.h / 2, 0, o.h / 2],
      [o.w / 2, o.h + offset, o.w / 2, o.h],
    ]
    const candidates = spots.map(([x, y, ax, ay]) => ({
      ...point(x, y), anchor: point(ax, ay), rotate: true, cursor: "grab",
    }))
    const rotation = candidates.find((p) => p.x > 18 && p.x < this.size.w - 18 &&
      p.y > (this.insetTop || 0) + 18 && p.y < this.size.h - 18) || candidates[0]
    return { corners, rotation }
  }
  handleAt(p, pointerType) {
    const item = this.transformItem
    if (!item) return null
    const { corners, rotation } = this.transformHandles(item)
    let nearest = null, distance = pointerType === "touch" ? 22 : 12
    for (const handle of [...corners, rotation]) {
      const gap = Math.hypot(p.x - handle.x, p.y - handle.y)
      if (gap >= distance) continue
      nearest = handle
      distance = gap
    }
    return nearest
  }
  drawTransform(o) {
    const { corners, rotation } = this.transformHandles(o)
    const ctx = this.ctx, size = this.touchHandles.matches ? 11 : 8
    ctx.save()
    ctx.strokeStyle = this.theme.accent
    ctx.fillStyle = this.theme.handle
    ctx.beginPath()
    ctx.moveTo(corners[0].x, corners[0].y)
    for (const p of corners.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.stroke()
    for (const p of corners) {
      ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size)
      ctx.strokeRect(p.x - size / 2, p.y - size / 2, size, size)
    }
    const { x, y, anchor } = rotation
    ctx.beginPath()
    ctx.moveTo(anchor.x, anchor.y)
    ctx.lineTo(x, y)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, this.touchHandles.matches ? 14 : 11, 0, 2 * Math.PI)
    ctx.fill()
    ctx.stroke()
    // A circular arrow distinguishes rotation from the square resize handles.
    ctx.lineWidth = 1.4
    ctx.lineCap = ctx.lineJoin = "round"
    ctx.beginPath()
    ctx.arc(x, y, 4.5, -0.55, Math.PI * 1.22)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x - 4.5, y - 0.2)
    ctx.lineTo(x - 3.5, y - 2.9)
    ctx.lineTo(x - 0.8, y - 2.2)
    ctx.stroke()
    ctx.restore()
  }
  draw() {
    if (!this.size) return
    const { w, h } = this.size,
      ctx = this.ctx,
      { z } = this.camera
    ctx.setTransform(this.el.width / (w || 1), 0, 0, this.el.height / (h || 1), 0, 0)
    ctx.clearRect(0, 0, w, h)
    const step = clamp(25 * z, 15, 32)
    ctx.fillStyle = this.theme.dot
    for (let x = ((this.camera.x % step) + step) % step; x < w; x += step)
      for (let y = ((this.camera.y % step) + step) % step; y < h; y += step)
        ctx.fillRect(Math.round(x), Math.round(y), 1.2, 1.2)
    ctx.font = "500 12px Studio,system-ui"
    ctx.lineWidth = 1
    for (const f of this.doc.frames) {
      const p = this.screen(f)
      ctx.fillStyle = this.theme.frame
      ctx.fillRect(p.x, p.y, f.w * z, f.h * z)
      ctx.strokeStyle = this.theme.frameLine
      ctx.strokeRect(p.x, p.y, f.w * z, f.h * z)
      ctx.fillStyle = this.theme.label
      if (this.frame !== f.id) ctx.fillText(f.name, p.x, p.y - 8)
    }
    const preview = this.transformPreview
    for (const object of this.doc.objects) {
      const o = preview?.id === object.id ? preview : object
      const p = this.screen(o)
      const box = layerBounds(o), q = o.angle ? this.screen(box) : p
      if (q.x > w || q.y > h || q.x + box.w * z < 0 || q.y + box.h * z < 0) continue
      const lift = this.revealing?.ids.has(o.id)
        ? 6 * Math.sin(Math.PI * Math.min(1, (performance.now() - this.revealing.since) / 440))
        : 0
      this.paint(ctx, o, p.x, p.y - lift, z)
      const msg = this.progress.get(o.pending)
      if (o.pending) {
        ctx.fillStyle = this.theme.surface
        const label = msg || "Splitting…"
        ctx.fillRect(p.x, p.y + o.h * z + 2, ctx.measureText(label).width + 12, 20)
        ctx.fillStyle = this.theme.accent
        ctx.fillText(label, p.x + 5, p.y + o.h * z + 16)
      } else if (
        !o.crop &&
        !this.selected.includes(o.id) &&
        !this.doc.frames.some((f) => encloses(f, o))
      ) {
        ctx.fillStyle = this.theme.label
        ctx.fillText(o.name, p.x, p.y - 8)
      }
    }
    const b = preview ? layerBounds(preview) : this.selection
    if (this.drag?.preview) {
      const p = this.screen(this.drag.preview)
      this.paint(ctx, this.drag.preview, p.x, p.y, z)
    }
    const single = preview || this.transformItem
    const multiple = !this.frame && this.selected.length > 1
    const hover = this.hovered && this.doc.objects.find(o => o.id === this.hovered)
    if (hover && (this.frame || !this.selected.includes(hover.id)) && !this.drag) {
      this.outline(hover)
      const p = this.screen(hover)
      const x = clamp(p.x, 2, Math.max(2, w - ctx.measureText(hover.name).width - 12))
      const y = Math.max(21, p.y - 4)
      ctx.fillStyle = this.theme.tag
      ctx.fillRect(x, y - 18, ctx.measureText(hover.name).width + 10, 18)
      ctx.fillStyle = "#fff"
      ctx.fillText(hover.name, x + 5, y - 5)
    }
    if (multiple && !this.drag?.marquee && !this.drag?.preview) {
      for (const item of this.items) this.outlineLayer(item)
    } else if (b && !this.drag?.marquee && !this.drag?.preview) {
      const p = this.screen(b)
      ctx.strokeStyle = this.theme.accent
      if (single) {
        if (single.crop) this.outline(single)
        this.drawTransform(single)
      } else ctx.strokeRect(p.x, p.y, b.w * z, b.h * z)
      const label = this.currentFrame?.name || this.items[0]?.name
      ctx.fillStyle = this.theme.accent
      ctx.fillText(label || "", p.x, p.y - 8)
    }
    if (this.drag?.marquee && this.drag.moved) {
      const { a, b } = this.drag
      ctx.fillStyle = this.theme.accent + "1f"
      ctx.strokeStyle = this.theme.accent
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    }
    this.events.render()
  }
  hit(p) {
    const matches = (o) => {
      if (!contains(layerBounds(o), p)) return false
      const item = this.images.get(o.src)
      if (!o.angle && (!o.crop || !item?.alpha)) return true
      const local = imageMatrix(o).inverse().transformPoint(p)
      if (local.x < 0 || local.y < 0 || local.x > o.w || local.y > o.h) return false
      if (!o.crop || !item?.alpha) return true
      const [x, y, w, h] = o.crop
      const col = clamp(Math.floor(x + local.x * w / o.w), x, x + w - 1),
        row = clamp(Math.floor(y + local.y * h / o.h), y, y + h - 1)
      return item.alpha[row * item.im.naturalWidth + col] > 32
    }
    const picked = this.pickedLayer && this.doc.objects.find(o => o.id === this.pickedLayer)
    return picked && matches(picked) ? picked : this.doc.objects.findLast(matches)
  }
  frameAt(p) {
    return this.doc.frames.findLast((f) => {
      const s = this.screen(f)
      return (
        p.x >= s.x - 3 &&
        p.x <= s.x + Math.max(65, f.name.length * 8) &&
        p.y >= s.y - 24 &&
        p.y <= s.y + 3
      )
    })
  }
  focus(f) {
    if (this.focused === f.id) {
      this.fit(bounds([...this.doc.objects, ...this.doc.frames]))
      this.focused = null
    } else {
      this.fit(f)
      this.focused = f.id
    }
    this.select(
      this.members(f).map((o) => o.id),
      f.id,
    )
    this.events.changed()
  }
  zoomAt(p, factor) {
    const src = this.world(p),
      z = clamp(this.camera.z * factor, 0.015, 12)
    this.camera = { x: p.x - src.x * z, y: p.y - src.y * z, z }
    this.draw()
    this.events.changed()
  }
  local(e) {
    const r = this.el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  startTransform(handle, p, pointer) {
    const item = this.transformItem, origin = this.screen(item)
    const matrix = layerMatrix(item, origin.x, origin.y, this.camera.z)
    const center = matrix.transformPoint({ x: item.w / 2, y: item.h / 2 })
    const inverse = matrix.inverse()
    this.drag = {
      pointer, a: p, b: p,
      transform: {
        item, handle, center, inverse, start: inverse.transformPoint(p), values: {},
        startAngle: Math.atan2(p.y - center.y, p.x - center.x),
      },
    }
  }
  moveTransform(p, snap) {
    const { a, transform } = this.drag
    if (!this.drag.moved && Math.hypot(p.x - a.x, p.y - a.y) < 3) return
    this.drag.moved = true
    const { item, handle, center, inverse, start, startAngle } = transform
    if (handle.rotate) {
      const delta = Math.atan2(p.y - center.y, p.x - center.x) - startAngle
      const angle = (item.angle || 0) + delta * degrees
      transform.values = { angle: normalizedAngle(snap ? Math.round(angle / 15) * 15 : angle) }
    } else {
      const { x, y } = inverse.transformPoint(p), { sx, sy } = handle
      const ratio = 1 + ((x - start.x) * sx * item.w + (y - start.y) * sy * item.h) /
        (item.w ** 2 + item.h ** 2)
      transform.values = resizedLayer(item, ratio, sx, sy)
    }
    this.el.style.cursor = handle.rotate ? "grabbing" : handle.cursor
    this.draw()
  }
  endTransform(commit = false) {
    const drag = this.drag
    if (!drag?.transform) return false
    this.drag = null
    this.el.style.cursor = "grab"
    if (this.el.hasPointerCapture(drag.pointer)) this.el.releasePointerCapture(drag.pointer)
    if (commit && drag.moved) this.changeTransform(drag.transform.item, drag.transform.values)
    this.draw()
    return true
  }
  bind() {
    const el = this.el
    const touches = new Map()
    let pinch = null
    const touchPair = () => {
      const [a, b] = [...touches.values()]
      return {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      }
    }
    el.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "touch" || !this.events.enabled()) return
        touches.set(e.pointerId, this.local(e))
        if (touches.size === 2) {
          if (!this.endTransform() && this.drag?.moved && !this.drag.marquee && !this.drag.preview)
            this.events.changed()
          this.drag = null
          this.draw()
          const pair = touchPair()
          pinch = { anchor: this.world(pair), z: this.camera.z, d: pair.d }
          for (const pointer of touches.keys()) el.setPointerCapture(pointer)
        }
        if (pinch) e.stopImmediatePropagation()
      },
      true,
    )
    el.addEventListener(
      "pointermove",
      (e) => {
        if (!touches.has(e.pointerId)) return
        touches.set(e.pointerId, this.local(e))
        if (!pinch) return
        e.stopImmediatePropagation()
        if (touches.size < 2) return
        const pair = touchPair(),
          z = clamp((pinch.z * pair.d) / pinch.d, 0.015, 12)
        this.camera = { z, x: pair.x - pinch.anchor.x * z, y: pair.y - pinch.anchor.y * z }
        this.draw()
      },
      true,
    )
    for (const name of ["pointerup", "pointercancel"])
      el.addEventListener(
        name,
        (e) => {
          if (!touches.delete(e.pointerId) || !pinch) return
          e.stopImmediatePropagation()
          if (!touches.size) {
            pinch = null
            this.events.changed()
          }
        },
        true,
      )
    el.addEventListener("pointerdown", (e) => {
      if (this.secondaryClick(e) || this.drag || !this.events.enabled()) return
      el.focus({ preventScroll: true })
      this.events.dismiss()
      const p = this.local(e), wp = this.world(p), panAnywhere = this.space || e.button === 1
      if (e.button === 0 && !panAnywhere && !e.shiftKey && this.selectionModifier(e)) {
        this.last = wp
        const hit = this.hit(wp)
        if (hit) this.toggleSelection(hit.id)
        else this.draw()
        e.preventDefault()
        return
      }
      const handle = !panAnywhere && this.handleAt(p, e.pointerType)
      if (handle && (!e.shiftKey || handle.rotate)) {
        this.startTransform(handle, p, e.pointerId)
        el.setPointerCapture(e.pointerId)
        e.preventDefault()
        this.draw()
        return
      }
      const frame = panAnywhere ? null : this.frameAt(p)
      const hit = panAnywhere || frame ? null : this.hit(wp)
      const background = !panAnywhere && !frame && !hit
      const marquee = !panAnywhere && !frame && e.shiftKey
      // Inside a multi-selection, a click can pick another layer while a drag moves the group.
      const group = !panAnywhere && !frame && !marquee && this.groupAt(wp)
      if (frame)
        this.select(
          this.members(frame).map((o) => o.id),
          frame.id,
        )
      else if (hit && !group && !marquee && (!this.selected.includes(hit.id) || this.frame))
        this.select([hit.id])
      this.last = wp
      this.hovered = null
      // Dragging a split object pulls it off its image and reveals the filled-in layers below.
      // Alt/Option-drag leaves it in place and drags a copy. Grabbing the background moves the stack.
      const stacked = hit?.stack && this.selected.length === 1 && !marquee ? hit : null
      this.drag = {
        pointer: e.pointerId,
        a: p,
        b: p,
        pan: panAnywhere || (background && !marquee && !group),
        group,
        clickedLayer: group ? hit?.id : null,
        marquee,
        background,
        toggle: marquee && hit?.id,
        touchDown: background && e.pointerType === "touch" ? e.timeStamp : null,
        frame: frame && { ...frame },
        camera: { ...this.camera },
        base: (stacked?.base && !e.altKey
          ? this.doc.objects.filter((o) => o.stack === stacked.stack)
          : this.items
        ).map((o) => ({ ...o })),
        copyLayer: stacked && e.altKey ? stacked : null,
        pullLayer: stacked && !stacked.base && !e.altKey ? stacked : null,
        extra: e.shiftKey ? [...this.selected] : [],
      }
      el.setPointerCapture(e.pointerId)
      e.preventDefault()
      if (group) this.draw()
    })
    const move = (e) => {
      const d = this.drag,
        p = this.local(e)
      if (!d) {
        const last = this.world(p)
        this.last = last
        const additive = this.selectionModifier(e)
        const group = !this.space && !e.shiftKey && !additive && this.groupAt(last)
        const handle = !this.space && !additive && e.pointerType !== "touch"
          ? this.handleAt(p, e.pointerType) : null
        const control = handle && (!e.shiftKey || handle.rotate) ? handle : null
        const layer = !group && !control && !this.space && !e.shiftKey && e.pointerType !== "touch" ? this.hit(last) : null
        el.style.cursor = control?.cursor || (group ? "move" : e.shiftKey && !this.space ? "crosshair" : e.altKey && layer?.stack ? "copy" : "grab")
        const hovered = layer?.crop ? layer.id : null
        if (hovered !== this.hovered) {
          this.hovered = hovered
          this.draw()
        }
        return
      }
      if (d.pointer !== e.pointerId || d.transform) return
      d.b = p
      const dx = p.x - d.a.x,
        dy = p.y - d.a.y,
        z = this.camera.z
      if (!d.moved && Math.hypot(dx, dy) < 3) return
      if (!d.moved) {
        d.moved = true
        if (d.touchDown !== null && e.timeStamp - d.touchDown >= 450) {
          d.marquee = true
          d.pan = false
        }
        el.style.cursor = d.marquee ? "crosshair" : d.copyLayer ? "copy" : "grabbing"
        if (d.copyLayer) {
          d.preview = { ...d.copyLayer, id: uid(), stack: null, base: false }
          delete d.preview.pending
          delete d.preview.started
        } else if (!d.pan && !d.marquee) {
          this.events.checkpoint()
          const pulled = d.pullLayer && this.doc.objects.find((o) => o.id === d.pullLayer.id)
          if (pulled) {
            pulled.stack = null
            pulled.base = false
          }
          if (!d.frame && !d.group) {
            const lifted = this.items.filter((o) => o.crop && !o.base)
            this.doc.objects = [...this.doc.objects.filter((o) => !lifted.includes(o)), ...lifted]
          }
        }
      }
      if (d.pan) {
        this.camera.x = d.camera.x + dx
        this.camera.y = d.camera.y + dy
      } else if (d.preview) {
        d.preview.x = d.copyLayer.x + dx / z
        d.preview.y = d.copyLayer.y + dy / z
      } else if (!d.marquee) {
        for (const before of d.base) {
          const o = this.doc.objects.find((item) => item.id === before.id)
          if (!o) continue
          o.x = before.x + dx / z
          o.y = before.y + dy / z
        }
        if (d.frame) {
          this.currentFrame.x = d.frame.x + dx / z
          this.currentFrame.y = d.frame.y + dy / z
        }
      }
      this.draw()
    }
    el.addEventListener("pointermove", move)
    const end = (e) => {
      const d = this.drag
      if (!d || e.pointerId !== d.pointer) return
      if (d.transform) {
        if (e.type === "pointerup") this.moveTransform(this.local(e), e.shiftKey)
        this.endTransform(e.type === "pointerup")
        return
      }
      if (d.group && e.type === "pointerup") move(e)
      if (!d.moved && e.type === "pointerup") {
        if (d.toggle) this.toggleSelection(d.toggle)
        else if (d.clickedLayer && !this.selected.includes(d.clickedLayer)) this.select([d.clickedLayer])
        else if (d.background && !d.marquee) this.select()
      } else if (d.marquee && d.moved && e.type === "pointerup") {
        const a = this.world(d.a),
          b = this.world(d.b),
          rect = {
            x: Math.min(a.x, b.x) - 1 / this.camera.z,
            y: Math.min(a.y, b.y) - 1 / this.camera.z,
            w: Math.abs(b.x - a.x) + 2 / this.camera.z,
            h: Math.abs(b.y - a.y) + 2 / this.camera.z,
          }
        this.selected = [
          ...new Set([
            ...d.extra,
            ...this.doc.objects.filter((o) => encloses(rect, layerBounds(o))).map((o) => o.id),
          ]),
        ]
        this.frame = null
      }
      this.last = this.world(d.b)
      this.drag = null
      if (d.preview && e.type === "pointerup") {
        this.events.checkpoint()
        this.doc.objects.push(d.preview)
        this.select([d.preview.id])
      }
      el.style.cursor = e.shiftKey && !this.space ? "crosshair" : "grab"
      this.draw()
      if (d.moved && !d.marquee && !(d.preview && e.type === "pointercancel")) {
        if (!d.pan && !d.frame)
          this.settle(this.doc.objects.filter((o) => d.base.some((b) => b.id === o.id)))
        this.events.changed()
      }
    }
    el.addEventListener("pointerup", end)
    el.addEventListener("pointercancel", end)
    // A drag can cross the toolbars or other controls overlaid on the canvas.
    window.addEventListener("pointermove", (e) => {
      if (this.drag?.transform && this.drag.pointer === e.pointerId)
        this.moveTransform(this.local(e), e.shiftKey)
      else if (this.drag?.group && e.target !== el) move(e)
    })
    for (const type of ["pointerup", "pointercancel"])
      window.addEventListener(type, (e) => {
        if ((this.drag?.transform || this.drag?.group) && this.drag.pointer === e.pointerId && e.target !== el) {
          touches.delete(e.pointerId)
          end(e)
        }
      })
    el.addEventListener("pointerleave", () => {
      if (this.hovered) {
        this.hovered = null
        this.draw()
      }
    })
    el.addEventListener("dblclick", (e) => {
      if (this.secondaryClick(e) || this.selectionModifier(e)) return
      const p = this.local(e),
        f = this.frameAt(p)
      if (this.handleAt(p, e.pointerType)) return
      if (f) this.focus(f)
      else if (!this.hit(this.world(p))) this.events.add()
    })
    // Safari on macOS reports trackpad pinches as gesture events. Touchscreens
    // already have a two-pointer handler; Chromium and Firefox send Ctrl+wheel.
    let gestureZoom = null
    el.addEventListener("gesturestart", (e) => {
      if (touches.size || this.drag || !this.events.enabled()) return
      e.preventDefault()
      gestureZoom = this.camera.z
    }, { passive: false })
    el.addEventListener("gesturechange", (e) => {
      if (gestureZoom === null) return
      e.preventDefault()
      this.zoomAt(this.local(e), (gestureZoom * e.scale) / this.camera.z)
    }, { passive: false })
    el.addEventListener("gestureend", () => { gestureZoom = null })
    // A mouse wheel moves in whole notches (Windows and Linux report 120 per notch, Firefox
    // reports lines); trackpads send small continuous deltas. Notches zoom at the pointer by a
    // fixed step, with or without Ctrl/⌘. Trackpads pan, and their pinch (Ctrl+wheel) zooms.
    let lastWheel = { at: -Infinity, trackpad: false }
    el.addEventListener(
      "wheel",
      (e) => {
        if (!this.events.enabled()) return
        e.preventDefault()
        if (this.drag || pinch || gestureZoom !== null) return
        const mode = e.deltaMode
        const dx = e.deltaX * (mode === 1 ? 16 : mode === 2 ? el.clientWidth : 1)
        const dy = e.deltaY * (mode === 1 ? 16 : mode === 2 ? el.clientHeight : 1)
        const p = this.local(e)
        const notch =
          dy !== 0 &&
          (mode === 1 ||
            (e.deltaX === 0 && Math.abs(dy) >= 50 && e.wheelDeltaY && e.wheelDeltaY % 120 === 0))
        const mouse = notch && !(lastWheel.trackpad && e.timeStamp - lastWheel.at < 150)
        lastWheel = { at: e.timeStamp, trackpad: !mouse }
        if (mouse) this.zoomAt(p, dy < 0 ? 1.22 : 1 / 1.22)
        else if (e.ctrlKey || e.metaKey) this.zoomAt(p, Math.exp(-clamp(dy, -120, 120) * 0.01))
        else {
          this.camera.x -= dx
          this.camera.y -= dy
          this.events.changed()
        }
        this.last = this.world(p)
      },
      { passive: false },
    )
  }
  async bitmap(list = this.currentFrame ? this.members(this.currentFrame) : this.items, b = this.selection) {
    if (!b) throw new Error("Select an image or frame first.")
    await Promise.all(list.map((o) => this.image(o.src)))
    const scale = Math.min(
      1,
      8192 / Math.max(1, b.w, b.h),
      Math.sqrt(32000000 / Math.max(1, b.w * b.h)),
    )
    const c = document.createElement("canvas")
    c.width = Math.max(1, Math.ceil(b.w * scale - 1e-9))
    c.height = Math.max(1, Math.ceil(b.h * scale - 1e-9))
    const ctx = c.getContext("2d")
    for (const o of list) this.paint(ctx, o, (o.x - b.x) * scale, (o.y - b.y) * scale, scale)
    return new Promise((resolve, reject) =>
      c.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("PNG export failed."))),
        "image/png",
      ),
    )
  }
}
