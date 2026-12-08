// Layer dimensions describe the unrotated rectangle. Transforms pivot at its center.
export function layerMatrix(o, x = o.x, y = o.y, scale = 1) {
  return new DOMMatrix()
    .translateSelf(x + o.w * scale / 2, y + o.h * scale / 2)
    .rotateSelf(o.angle || 0)
    .scaleSelf(scale, scale)
    .translateSelf(-o.w / 2, -o.h / 2)
}

export function imageMatrix(o, x, y, scale) {
  return layerMatrix(o, x, y, scale)
    .translateSelf(o.flipX ? o.w : 0, o.flipY ? o.h : 0)
    .scaleSelf(o.flipX ? -1 : 1, o.flipY ? -1 : 1)
}

export function layerBounds(o) {
  if (!o.angle) return o
  const { a, b, c, d } = layerMatrix(o)
  const w = Math.abs(a) * o.w + Math.abs(c) * o.h
  const h = Math.abs(b) * o.w + Math.abs(d) * o.h
  return { x: o.x + (o.w - w) / 2, y: o.y + (o.h - h) / 2, w, h }
}

export function resizedLayer(o, factor, sx = 0, sy = 0) {
  // Keep tiny layers editable while preventing a drag through zero from flipping them.
  const scale = Math.max(Math.min(1, 1 / Math.min(o.w, o.h)), factor)
  const w = o.w * scale, h = o.h * scale
  const center = layerMatrix(o).transformPoint({
    x: (o.w + sx * (w - o.w)) / 2,
    y: (o.h + sy * (h - o.h)) / 2,
  })
  return { x: center.x - w / 2, y: center.y - h / 2, w, h }
}

export function normalizedAngle(degrees) {
  return ((degrees % 360 + 540) % 360) - 180
}
