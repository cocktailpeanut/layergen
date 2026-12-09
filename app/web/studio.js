import { Board, bounds, mac, newDocument, uid } from "./board.js"
import { normalizedAngle, resizedLayer } from "./layer-geometry.js"
import { CanvasStore, createProject, request } from "./projects.js"
import { requestedLayers, Splits } from "./splits.js"
import { LayerPicker } from "./layer-picker.js"

const $ = (id) => document.getElementById(id)
const selectionActions = $("selection-actions")
const transformBar = $("layer-transform")
const transformInputs = [...transformBar.querySelectorAll("input")]
const flipButtons = [...transformBar.querySelectorAll("[data-flip]")]
const copyLayerAction = $("layer-copy-action")
const canvasSearch = $("canvas-search")
const recentCanvasLimit = 5
const canvasDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const copyOf = (value) => JSON.parse(JSON.stringify(value))
const store = new CanvasStore(status)
let config,
  speeds = ["exact"],
  splits,
  busy = false,
  ready = false,
  menu = false,
  editingLayer = null,
  namingAction,
  previewUrl,
  clipboard,
  pasteTimer,
  canvases = [],
  recentVisits = [],
  listingCanvases
const undo = [],
  redo = []
const idleHint = matchMedia("(pointer: coarse)").matches
  ? "Drag empty space to pan · Press and hold, then drag to select"
  : "Drag empty space to pan · Shift-drag to select"
const editable = (target) => target.closest?.("input,textarea,select,[contenteditable=true]")
const enabled = () => ready && !busy
function status(message, error = false) {
  $("message").textContent = message
  $("message").classList.toggle("error", error)
}
function attempt(fn) {
  return async (...args) => {
    if (busy) return
    busy = true
    try {
      await fn(...args)
    } catch (err) {
      status(err.message || "Could not finish the action.", true)
    } finally {
      busy = false
      board.draw()
    }
  }
}
const board = new Board($("board"), {
  enabled,
  render,
  status,
  checkpoint,
  changed,
  dismiss,
  add: () => $("file").click(),
})
const layerPicker = new LayerPicker(board, $("layer-badges"), $("layer-picker"))
function changed() {
  if (!store.project) return
  board.doc.view = { ...board.camera }
  board.doc.viewport = { w: board.el.clientWidth, h: board.el.clientHeight }
  store.project.document = board.doc
  store.changed()
  board.draw()
}
function snapshot() {
  return copyOf({ doc: board.doc, selection: board.selected, frame: board.frame })
}
function checkpoint() {
  undo.push(snapshot())
  if (undo.length > 40) undo.shift()
  redo.length = 0
}
async function restoreHistory(from, to) {
  if (!from.length) return
  const next = from.pop()
  to.push(snapshot())
  const camera = board.camera
  // History edits the composition. A submitted engine job keeps its source until it finishes.
  for (const item of next.doc.objects) {
    delete item.pending
    delete item.started
  }
  for (const source of board.doc.objects.filter((o) => o.pending)) {
    const existing = next.doc.objects.find((o) => o.id === source.id)
    if (existing) Object.assign(existing, { pending: source.pending, started: source.started })
    else next.doc.objects.push({ ...source })
  }
  await board.load(next.doc)
  board.camera = camera
  board.select(next.selection, next.frame)
  changed()
}
function dismiss() {
  layerPicker.close()
  menu = false
  editingLayer = null
  $("query").value = ""
  $("suggestions").hidden = true
}
function defaultCommand() {
  if (board.frame) return "Export PNG"
  if (board.selected.length > 1) return "Create frame"
  const item = board.items[0]
  if (item?.pending) return "Cancel split"
  if (item?.crop) return "Copy layer"
  return item ? "Split into layers" : "Open canvas"
}
const promptField = $("split-prompt")
for (let n = 1; n <= 32; n++)
  $("count").add(new Option(n + (n === 1 ? " layer" : " layers"), String(n)))

function splitImage() {
  const item = board.selected.length === 1 ? board.items[0] : null
  return !menu && !board.frame && item && !item.pending && (!item.crop || editingLayer === item.id)
    ? item : null
}
function splitDraft(item) {
  return item.split || { count: board.doc.settings.count, resolution: board.doc.settings.resolution, prompt: "" }
}
// Fast is only offered by engines that report it. A canvas saved with Fast falls back to Exact elsewhere.
function splitSpeed(draft) {
  return speeds.includes(draft.speed) ? draft.speed : "exact"
}
function editDraft(values) {
  const item = splitImage()
  if (!item) return
  item.split = { ...splitDraft(item), ...values }
  changed()
}
function openSplit(item) {
  dismiss()
  editingLayer = item.id
  board.draw()
  promptField.focus()
}
const submitSplit = attempt(async () => {
  const item = splitImage()
  if (!item || !promptField.reportValidity()) return
  const draft = splitDraft(item)
  board.el.focus({ preventScroll: true })
  await splits.start(item, { ...draft, count: Number($("count").value), speed: splitSpeed(draft) }, config, false)
})
function renderBar() {
  $("zoom").textContent = Math.round(board.camera.z * 100) + "%"
  $("canvas-button").disabled = !ready
  $("undo").disabled = !ready || !undo.length
  $("redo").disabled = !ready || !redo.length
  const name = store.project?.name || "Canvas"
  if ($("canvas-name").textContent !== name) {
    $("canvas-name").textContent = name
    document.title = name + " · LayerGen"
  }
}
function updateCanvasInset() {
  board.insetTop = $("bar").offsetHeight
}
function transformValue(item, key) {
  const value = item[key] || 0
  return Number(value.toFixed(2)) || Number(value.toPrecision(3))
}
function renderTransform(item) {
  transformBar.hidden = !item
  if (!item) return
  for (const button of flipButtons) {
    button.disabled = busy
    button.setAttribute("aria-pressed", String(!!item[button.dataset.flip]))
  }
  for (const input of transformInputs) {
    input.disabled = busy
    if (input !== document.activeElement) {
      const value = String(transformValue(item, input.dataset.transform))
      if (input.value !== value) input.value = value
    }
  }
}
function renderCommand(form, image) {
  form.classList.toggle("composing", !!image)
  promptField.hidden = $("split-controls").hidden = !image
  $("query").hidden = !!image
  $("enter").setAttribute("aria-label", image ? "Split image" : "Run command")
  if (image) {
    const draft = splitDraft(image)
    if (promptField.value !== draft.prompt) promptField.value = draft.prompt
    const count = requestedLayers(draft.prompt)?.count ?? draft.count
    $("count").value = String(count)
    $("resolution").value = String(draft.resolution)
    $("speed").hidden = speeds.length < 2
    $("speed").value = splitSpeed(draft)
    promptField.setCustomValidity($("count").value ? "" : "Choose a layer count from 1 to 32.")
    $("suggestions").hidden = true
  } else promptField.setCustomValidity("")
  $("query").placeholder = menu ? "Type a command…" : board.transformItem?.crop ? "Search layer actions…" : defaultCommand()
}
function positionSelectionActions(selection, layer) {
  const { clientWidth, clientHeight } = board.el
  const { offsetWidth: width, offsetHeight: height } = selectionActions
  const minY = (board.insetTop || 0) + 8, bottom = clientHeight - 32
  const place = (x, y) => ({
    x: Math.max(8, Math.min(clientWidth - width - 8, x)),
    y: Math.max(minY, Math.min(bottom - height, y)),
  })
  let position
  if (selection) {
    const start = board.screen(selection)
    const end = board.screen({ x: selection.x + selection.w, y: selection.y + selection.h })
    const middleX = (start.x + end.x - width) / 2
    const middleY = (start.y + end.y - height) / 2
    const gap = layer ? 24 : 12
    const rotation = layer && board.transformHandles(layer).rotation
    const left = Math.min(start.x, rotation ? rotation.x - 15 : start.x) - gap
    const right = Math.max(end.x, rotation ? rotation.x + 15 : end.x) + gap
    const top = Math.min(start.y, rotation ? rotation.y - 15 : start.y) - gap
    const lower = Math.max(end.y, rotation ? rotation.y + 15 : end.y) + gap
    const vertical = [
      place(middleX, lower),
      place(middleX, top - height),
    ]
    const horizontal = [
      place(right, middleY),
      place(left - width, middleY),
    ]
    const candidates = layer ? [...horizontal, ...vertical] : [...vertical, ...horizontal]
    // Prefer a spot beside a layer, and fall back to the least overlap.
    const overlap = ({ x, y }) =>
      Math.max(0, Math.min(x + width, right) - Math.max(x, left)) *
      Math.max(0, Math.min(y + height, lower) - Math.max(y, top))
    position = candidates.reduce((best, next) => overlap(next) < overlap(best) ? next : best)
  } else position = place((clientWidth - width) / 2, clientHeight / 2 + 12)
  selectionActions.style.left = position.x + "px"
  selectionActions.style.top = position.y + "px"
  const below = bottom - position.y - height, above = position.y - minY
  const up = below < 194 && above > below
  selectionActions.classList.toggle("up", up)
  selectionActions.style.setProperty("--suggestions-height", Math.max(0, Math.min(190, (up ? above : below) - 4)) + "px")
}
function render() {
  renderBar()
  layerPicker.render(ready)
  $("empty").hidden = !ready || board.doc.objects.length > 0 || board.doc.frames.length > 0 || menu
  const form = $("command"), selection = board.selection
  const draggingTransform = !!board.drag?.transform
  const visible = ready && !layerPicker.open && !board.drag?.group && (!board.drag?.moved || draggingTransform)
  const layer = visible && board.transformItem
  const image = visible && !draggingTransform && splitImage()
  const showCopy = !!layer?.crop && !draggingTransform && !menu && !image
  renderTransform(layer && (board.transformPreview || layer))
  copyLayerAction.hidden = !showCopy
  $("copy-layer").disabled = busy
  form.hidden = !visible || draggingTransform || (!selection && !menu)
  selectionActions.hidden = transformBar.hidden && form.hidden
  if (selectionActions.hidden) return
  selectionActions.classList.toggle("layer-menu", !!layer)
  if (!form.hidden) renderCommand(form, image)
  selectionActions.classList.toggle("transforming", draggingTransform)
  positionSelectionActions(selection, layer)
}
function showCommands(value = "") {
  if (!ready) return
  layerPicker.close()
  menu = true
  $("query").value = value
  board.draw()
  suggest()
  $("query").focus({ preventScroll: true })
}
function suggest() {
  const text = $("query").value.trim().toLowerCase(),
    container = $("suggestions")
  const choices = actions()
    .filter((a) => a.name.includes(text))
    .slice(0, 16)
  container.replaceChildren(
    ...choices.map((a) => {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.textContent = a.name
      btn.onclick = () => run(a.name)
      return btn
    }),
  )
  container.hidden = !menu || !choices.length
}
function updateLocation(project) {
  const url = new URL(location.href)
  url.searchParams.set("canvas", project.id)
  history.replaceState(null, "", url)
}
function recentCanvasIds() {
  try {
    const ids = JSON.parse(localStorage.getItem("ming.recentCanvases"))
    if (Array.isArray(ids)) return ids
  } catch {}
  return recentVisits
}
function rememberCanvas({ id, name, updated }) {
  const record = { id, name, updated }
  const index = canvases.findIndex((canvas) => canvas.id === id)
  if (index === -1) canvases.unshift(record)
  else canvases[index] = record
  recentVisits = [id, ...recentCanvasIds().filter((canvasId) => canvasId !== id)].slice(0, recentCanvasLimit)
  try {
    localStorage.setItem("ming.recentCanvases", JSON.stringify(recentVisits))
  } catch {}
}
function listCanvases() {
  if (!listingCanvases) {
    listingCanvases = request("/studio/canvases")
      .then((list) => {
        canvases = list
        return list
      })
      .finally(() => { listingCanvases = null })
  }
  return listingCanvases
}
async function activate(project) {
  ready = false
  dismiss()
  undo.length = redo.length = 0
  project.document = { ...newDocument(), ...project.document }
  // Carry previously saved per-line instructions onto the images already on that canvas.
  const previous = project.document.settings
  if (previous.plan?.trim()) {
    const prompt = previous.plan.split(/\r?\n/).filter((line) => line.trim())
      .map((line, i) => `Layer ${i + 1}: ${line.trim()}`).join("\n")
    for (const item of project.document.objects)
      if (!item.split) item.split = { prompt, count: previous.count, resolution: previous.resolution }
    delete previous.plan
  }
  store.attach(project)
  updateLocation(project)
  status(idleHint)
  await board.load(project.document)
  rememberCanvas(project)
  ready = true
  board.draw()
  splits?.poll()
}
async function openProject(id) {
  if (id === store.project.id) return
  await store.flush()
  await activate(await request("/studio/canvases/" + id))
}
const chooseCanvas = attempt(async (id) => {
  await openProject(id)
  $("picker").close()
  board.el.focus({ preventScroll: true })
})
function renderRecentCanvases() {
  const list = $("recent-canvases"), current = store.project
  const byId = new Map(canvases.map((canvas) => [canvas.id, canvas]))
  byId.set(current.id, current)
  const ids = [...new Set([current.id, ...recentCanvasIds(), ...byId.keys()])]
    .filter((id) => byId.has(id)).slice(0, recentCanvasLimit)
  if (ids.length === list.childElementCount && ids.every((id, i) => {
    const button = list.children[i]
    return button.dataset.canvasId === id && button.title === byId.get(id).name
  })) return
  const focusId = list.contains(document.activeElement) ? document.activeElement.dataset.canvasId : null
  list.replaceChildren(...ids.map((id) => {
    const button = document.createElement("button")
    button.type = "button"
    button.dataset.canvasId = id
    button.setAttribute("role", "menuitemradio")
    button.setAttribute("aria-checked", String(id === current.id))
    const name = document.createElement("span")
    name.textContent = button.title = byId.get(id).name
    button.append(name)
    return button
  }))
  if (focusId) {
    const next = [...list.children].find((button) => button.dataset.canvasId === focusId) || list.firstElementChild
    next?.focus({ preventScroll: true })
  }
}
function openRecentCanvases() {
  renderRecentCanvases()
  listCanvases().then(() => {
    if (!$("canvas-menu").hidden) renderRecentCanvases()
  }).catch(() => {})
}
function renderCanvasPicker() {
  const query = canvasSearch.value.trim().toLocaleLowerCase()
  const list = canvases.filter((canvas) => canvas.name.toLocaleLowerCase().includes(query))
  const results = $("projects")
  results.replaceChildren(
    ...list.map((p) => {
      const button = document.createElement("button")
      button.type = "button"
      if (p.id === store.project.id) button.setAttribute("aria-current", "true")
      const details = document.createElement("span")
      const name = document.createElement("span"), edited = document.createElement("time")
      name.className = "project-name"
      name.textContent = p.name
      const updated = new Date(p.updated * 1000)
      edited.dateTime = updated.toISOString()
      edited.textContent = canvasDate.format(updated)
      details.append(name, edited)
      button.append(details)
      button.onclick = () => chooseCanvas(p.id)
      return button
    }),
  )
  results.scrollTop = 0
  results.hidden = !list.length
  $("no-canvas-results").hidden = !!list.length
}
async function openPicker() {
  await listCanvases()
  canvasSearch.value = ""
  renderCanvasPicker()
  $("picker").showModal()
  canvasSearch.focus({ preventScroll: true })
}
function nameDialog(title, initial, action) {
  $("picker").close()
  $("name-title").textContent = title
  $("name").value = initial
  namingAction = action
  $("naming").showModal()
  $("name").select()
}
function createDialog(fromSelection = false) {
  const packet = fromSelection ? capture() : null
  nameDialog(fromSelection ? "New canvas from selection" : "New canvas", "", async (name) => {
    await store.flush()
    await activate(await createProject(name))
    if (packet) {
      await place(packet, board.center())
      board.fit(board.selection)
      changed()
    }
  })
}
function saveCopy() {
  nameDialog("Save a copy", store.project.name + " copy", async (name) => {
    // A copy can still preserve this window's edits if the original has a save conflict.
    await store.flush().catch(() => {})
    const doc = copyOf(board.doc)
    const project = await createProject(name)
    const result = await request("/studio/canvases/" + project.id, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, document: doc, revision: project.revision }),
    })
    await activate({ ...project, document: doc, revision: result.revision })
    status("Saved a separate copy.")
  })
}
function addObject(info, at) {
  return { id: uid(), ...info, x: at.x - info.w / 2, y: at.y - info.h / 2 }
}
async function importFiles(files, point) {
  let n = 0
  for (const file of files) {
    if (
      !(file.type
        ? ["image/png", "image/jpeg", "image/webp"].includes(file.type)
        : /\.(png|jpe?g|webp)$/i.test(file.name))
    )
      throw new Error("Choose a PNG, JPEG or WebP image.")
    if (file.size >= 64 * 1024 * 1024) throw new Error("Choose an image smaller than 64 MB.")
    const form = new FormData()
    form.set("image", file, file.name || "Pasted image.png")
    status("Adding image…")
    const asset = await request("/studio/assets", { method: "POST", body: form })
    await board.image(asset.url)
    const empty = !board.doc.objects.length
    checkpoint()
    const obj = addObject(
      {
        name: file.name || "Pasted image",
        src: asset.url,
        asset: asset.id,
        w: asset.width,
        h: asset.height,
      },
      { x: point.x + (n * 24) / board.camera.z, y: point.y + (n * 24) / board.camera.z },
    )
    board.doc.objects.push(obj)
    board.settle([obj])
    if (empty) board.fit(obj)
    board.select([obj.id])
    changed()
    n++
  }
  board.el.focus({ preventScroll: true })
  status("Type a split prompt, or press Enter for an automatic split.")
}
async function example() {
  const empty = !board.doc.objects.length
  const room = {
    id: uid(),
    name: "Room study",
    src: "/room-study.png",
    example: true,
    w: 576,
    h: 416,
  }
  const beach = { id: uid(), name: "Shoreline", src: "/sample/shoreline.jpg", w: 583, h: 388 }
  const c = empty ? { x: 0, y: 0 } : board.last || board.center(),
    phone = board.el.clientWidth < 560
  Object.assign(room, { x: c.x, y: c.y })
  Object.assign(beach, { x: c.x + (phone ? 42 : 699), y: c.y + (phone ? 518 : 94) })
  await Promise.all([board.image(room.src), board.image(beach.src)])
  checkpoint()
  board.doc.objects.push(room, beach)
  board.fit(bounds([room, beach]))
  board.select([room.id])
  changed()
  board.el.focus({ preventScroll: true })
  status("Press Enter to try the prepared six-layer split.")
}
function makeFrame() {
  const b = bounds(board.items)
  if (!b) throw new Error("Select the objects to frame.")
  checkpoint()
  const frame = {
    id: uid(),
    name: "Frame " + (board.doc.frames.length + 1),
    members: [...board.selected],
    ...b,
  }
  board.doc.frames.push(frame)
  board.select([...board.selected], frame.id)
  changed()
  status("Double-click the frame name to focus. Enter exports it.")
}
function remove() {
  if (!board.selection) return
  if (!board.frame && board.items.some((o) => o.pending))
    throw new Error("Cancel the split before removing this image.")
  checkpoint()
  if (board.frame) board.doc.frames = board.doc.frames.filter((f) => f.id !== board.frame)
  else board.doc.objects = board.doc.objects.filter((o) => !board.selected.includes(o.id))
  board.select()
  changed()
}
function reorder(front) {
  const selected = board.items
  const others = board.doc.objects.filter((o) => !board.selected.includes(o.id))
  checkpoint()
  board.doc.objects = front ? [...others, ...selected] : [...selected, ...others]
  changed()
}
function capture() {
  if (!board.selection) throw new Error("Select something to copy.")
  const partial = new Set(board.doc.objects.filter(o => !board.selected.includes(o.id)).map(o => o.stack))
  const objects = board.items.map((o) => {
    const item = { ...o }
    if (item.stack && partial.has(item.stack)) item.stack = null
    delete item.pending
    delete item.started
    return item
  })
  return copyOf({ objects, frame: board.currentFrame || null, box: board.selection })
}
async function place(packet, at) {
  await Promise.all(packet.objects.map((o) => board.image(o.src, !!o.crop)))
  const dx = at.x - packet.box.x - packet.box.w / 2,
    dy = at.y - packet.box.y - packet.box.h / 2
  const shifted = (o) => ({ ...o, id: uid(), x: o.x + dx, y: o.y + dy })
  checkpoint()
  const objects = packet.objects.map(shifted),
    f = packet.frame && shifted(packet.frame)
  const stacks = new Map()
  for (const o of objects) {
    if (o.stack) {
      if (!stacks.has(o.stack)) stacks.set(o.stack, uid())
      o.stack = stacks.get(o.stack)
    } else if (o.crop) o.stack = null
  }
  board.doc.objects.push(...objects)
  if (f) {
    f.members = objects.map((o) => o.id)
    board.doc.frames.push(f)
  } else board.settle(objects)
  board.select(
    objects.map((o) => o.id),
    f?.id,
  )
  changed()
}
function pastePoint(packet) {
  if (board.last && !packet.objects.some((o) => board.selected.includes(o.id))) return board.last
  return nearSelection()
}
function nearSelection() {
  const b = board.selection
  return b
    ? { x: b.x + b.w / 2 + 20 / board.camera.z, y: b.y + b.h / 2 + 20 / board.camera.z }
    : board.last || board.center()
}
const marker = "LayerGen selection "
function remember() {
  const packet = { id: uid(), ...capture() }
  clipboard = packet
  try {
    localStorage.setItem("ming.clip", JSON.stringify(packet))
  } catch {}
  return packet
}
function remembered() {
  try {
    return JSON.parse(localStorage.getItem("ming.clip")) || clipboard
  } catch {
    return clipboard
  }
}
function selectionName() {
  return board.currentFrame?.name || board.items[0]?.name || "Selection"
}
function download(url, name) {
  const a = document.createElement("a")
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
}
function filename(name) {
  return name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[^\p{L}\p{N}\s._-]/gu, "_") + ".png"
}
function preview(blob, name) {
  if (previewUrl) URL.revokeObjectURL(previewUrl)
  previewUrl = URL.createObjectURL(blob)
  $("png-name").textContent = name
  $("png-preview").src = previewUrl
  $("png-link").href = previewUrl
  $("png-link").download = filename(name)
  $("png").showModal()
}
function markSystemClipboard(packet) {
  // A native copy event can write text inside launchers that restrict the async image clipboard.
  const mark = (e) => {
    e.preventDefault()
    e.stopImmediatePropagation()
    e.clipboardData?.setData("text/plain", marker + packet.id)
  }
  document.addEventListener("copy", mark, true)
  try {
    document.execCommand("copy")
  } finally {
    document.removeEventListener("copy", mark, true)
  }
}
async function copySelection(showFallback = true, packet = remember(), marked = false) {
  if (!marked) markSystemClipboard(packet)
  const name = selectionName(),
    png = board.bitmap()
  if (navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "image/png": png,
          "text/plain": new Blob([marker + packet.id], { type: "text/plain" }),
        }),
      ])
      status("Copied. Paste on a canvas or into another app.")
      return
    } catch {}
  }
  if (showFallback) preview(await png, name)
  else await png
  status("Copied within the studio.")
}
async function paste() {
  const saved = remembered()
  if (navigator.clipboard?.read) {
    try {
      const entries = await navigator.clipboard.read()
      for (const item of entries) {
        const tag = item.types.includes("text/plain")
          ? await (await item.getType("text/plain")).text()
          : ""
        if (saved && tag === marker + saved.id) {
          await place(saved, pastePoint(saved))
          return
        }
        const type = item.types.find((t) => ["image/png", "image/jpeg", "image/webp"].includes(t))
        if (type) {
          const blob = await item.getType(type)
          await importFiles(
            [new File([blob], "Pasted image", { type })],
            board.last || board.center(),
          )
          return
        }
      }
    } catch {}
  }
  if (saved) {
    await place(saved, pastePoint(saved))
    return
  }
  throw new Error("Use your device’s Paste command or drop an image.")
}
function actions() {
  const list = [],
    add = (name, fn, aliases = []) => list.push({ name, fn, aliases })
  const item = board.items.length === 1 ? board.items[0] : null
  if (item && !board.frame && !item.pending) {
    add("split into layers", () => openSplit(item), [
      "split",
      "separate",
      "separate layers",
    ])
    if (item.example)
      add("run live split", () => {
        const draft = splitDraft(item)
        const count = requestedLayers(draft.prompt)?.count ?? draft.count
        return splits.start(item, { ...draft, count, speed: splitSpeed(draft) }, config, true)
      }, [
        "run split",
      ])
  }
  if (item?.pending) add("cancel split", () => splits.cancel(item))
  if (board.selection) {
    if (!board.frame) add("create frame", makeFrame, ["frame"])
    add(
      "export png",
      async () => {
        const name = selectionName(),
          url = URL.createObjectURL(await board.bitmap())
        download(url, filename(name))
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        status("Exported PNG.")
      },
      ["export"],
    )
    add("copy layer", copySelection, ["copy", "copy selection"])
    add("duplicate", () => place(capture(), nearSelection()))
    add("send to back", () => reorder(false), ["use as background", "background"])
    add("bring to front", () => reorder(true))
    if (item?.crop) add("download original layer", () => download(item.src, filename(item.name)))
    const jobs = new Set(board.items.map((o) => o.job))
    if (jobs.size === 1 && board.items[0]?.job)
      add(
        "download layers",
        () => download("/studio/jobs/" + board.items[0].job + "/layers.zip", "ming-layers.zip"),
        ["zip"],
      )
    add("new canvas from selection", () => createDialog(true))
    if (board.frame)
      add("rename frame", () => {
        const f = board.currentFrame
        nameDialog("Rename frame", f.name, (name) => {
          checkpoint()
          f.name = name
          changed()
        })
      })
    add("delete", remove, ["remove"])
  }
  add("paste", paste)
  add("add image", () => $("file").click(), ["import"])
  add("new canvas", () => createDialog())
  add("open canvas", openPicker, ["canvases", "switch canvas"])
  add("rename canvas", () =>
    nameDialog("Rename canvas", store.project.name, (name) => {
      store.project.name = name
      changed()
    }),
  )
  add("save a copy", saveCopy, ["save copy"])
  add("fit canvas", () => zoomTo("fit"), ["fit", "zoom to fit"])
  if (undo.length) add("undo", () => restoreHistory(undo, redo))
  if (redo.length) add("redo", () => restoreHistory(redo, undo))
  add("room study", example)
  add("engine status", async () => {
    const h = await request("/studio/health")
    status(h.device + (h.memory_profile === "offload" ? " · CPU offload" : " · Local inference"))
  })
  return list
}
const run = attempt(async (value) => {
  const text = (value.trim() || defaultCommand()).toLowerCase()
  const action = actions().find((a) => a.name === text || a.aliases.includes(text))
  if (!action) {
    showCommands(value)
    throw new Error("Choose a command for the current selection.")
  }
  dismiss()
  board.el.focus({ preventScroll: true })
  await action.fn()
})
$("split-layer").onclick = () => run("split into layers")
$("copy-layer").onclick = () => run("copy layer")
$("command").onsubmit = (e) => {
  e.preventDefault()
  if (splitImage()) submitSplit()
  else run($("query").value)
}
promptField.oninput = () => editDraft({ prompt: promptField.value })
promptField.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $("command").requestSubmit()
  }
}
$("count").onchange = () => {
  const count = Number($("count").value)
  const prompt = promptField.value
  const mention = requestedLayers(prompt)
  editDraft({ count, prompt: mention
    ? prompt.slice(0, mention.start) + count + prompt.slice(mention.end)
    : prompt })
}
$("resolution").onchange = () => editDraft({ resolution: Number($("resolution").value) })
$("speed").onchange = () => editDraft({ speed: $("speed").value })
$("query").onfocus = () => {
  menu = true
  suggest()
}
$("query").oninput = suggest

// Top bar: canvas menu, adding images, history, zoom, commands and the shortcuts sheet.
function zoomTo(target) {
  if (target === "fit") board.fit(bounds([...board.doc.objects, ...board.doc.frames]))
  else if (target === "selection") {
    const selection = board.selection || bounds(board.doc.objects)
    board.fit(selection)
    if (board.transformItem && !selectionActions.hidden) {
      const sideRoom = (board.el.clientWidth - selection.w * board.camera.z) / 2
      if (sideRoom < selectionActions.offsetWidth + 40)
        board.fit(selection, selectionActions.offsetHeight + 36)
    }
  } else if (target === "actual") board.zoomAt(board.viewCenter(), 1 / board.camera.z)
  else board.zoomAt(board.viewCenter(), target)
  board.draw()
  changed()
}
function chooseImage() {
  if (!enabled()) return
  board.last = board.center()
  $("file").click()
}
const closers = []
function closeMenus() {
  for (const close of closers) close()
}
function menuButton(button, menu, onChoose, onOpen) {
  const itemSelector = "[role=menuitem], [role=menuitemradio]"
  const items = () => [...menu.querySelectorAll(itemSelector)]
  const close = (focus = false) => {
    if (menu.hidden) return
    menu.hidden = true
    button.setAttribute("aria-expanded", "false")
    if (focus) button.focus()
  }
  closers.push(close)
  button.onclick = () => {
    if (!menu.hidden) return close(true)
    if (!enabled()) return
    closeMenus()
    onOpen?.()
    menu.hidden = false
    button.setAttribute("aria-expanded", "true")
    items()[0].focus()
  }
  menu.addEventListener("keydown", (e) => {
    const list = items(),
      i = list.indexOf(document.activeElement)
    if (e.key === "Tab") return close()
    // Keys inside an open menu never reach the canvas shortcuts.
    e.stopPropagation()
    if (e.key === "Escape") close(true)
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus()
    }
  })
  menu.addEventListener("click", (e) => {
    const item = e.target.closest(itemSelector)
    if (!item) return
    close(true)
    if (enabled()) onChoose(item)
  })
}
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".menu-wrap")) closeMenus()
})
menuButton($("canvas-button"), $("canvas-menu"), (item) => {
  const { canvas, canvasId } = item.dataset
  if (canvasId) chooseCanvas(canvasId)
  else if (canvas === "new") createDialog()
  else if (canvas === "all") attempt(openPicker)()
  else if (canvas === "copy") saveCopy()
  else
    nameDialog("Rename canvas", store.project.name, (name) => {
      store.project.name = name
      rememberCanvas(store.project)
      changed()
    })
}, openRecentCanvases)
menuButton($("zoom-button"), $("zoom-menu"), (item) => zoomTo(item.dataset.zoom))
$("zoom-in").onclick = () => enabled() && zoomTo(1.22)
$("zoom-out").onclick = () => enabled() && zoomTo(1 / 1.22)
$("undo").onclick = attempt(() => restoreHistory(undo, redo))
$("redo").onclick = attempt(() => restoreHistory(redo, undo))
$("add-image").onclick = chooseImage
$("help").onclick = () => $("shortcuts").showModal()
// theme.js picks the saved or system theme before paint; this button switches it and remembers the choice.
function renderTheme() {
  const dark = window.layergenTheme?.get() === "dark"
  const label = dark ? "Switch to light theme" : "Switch to dark theme"
  $("theme").setAttribute("aria-label", label)
  $("theme").title = label
  $("theme-icon").setAttribute("href", dark ? "#i-sun" : "#i-moon")
}
$("theme").onclick = () =>
  window.layergenTheme?.set(window.layergenTheme.get() === "dark" ? "light" : "dark")
window.addEventListener("layergen-theme", () => {
  board.refreshTheme()
  renderTheme()
  board.draw()
})
renderTheme()
$("commands").onclick = () => showCommands()
$("choose").onclick = chooseImage
for (const key of document.querySelectorAll("kbd[data-mod]"))
  key.textContent = (mac ? "⌘" : "Ctrl+") + key.textContent
for (const key of document.querySelectorAll("kbd[data-alt]")) key.textContent = mac ? "⌥" : "Alt"
$("undo").title = `Undo (${mac ? "⌘Z" : "Ctrl+Z"})`
$("redo").title = `Redo (${mac ? "⇧⌘Z" : "Ctrl+Shift+Z"})`
$("zoom-in").title = `Zoom in (${mac ? "⌘+" : "Ctrl++"})`
$("zoom-out").title = `Zoom out (${mac ? "⌘−" : "Ctrl+−"})`
const chromeResize = new ResizeObserver(() => {
  updateCanvasInset()
  board.draw()
})
chromeResize.observe($("bar"))
chromeResize.observe(selectionActions)
updateCanvasInset()
for (const button of flipButtons) {
  button.onclick = () => {
    const item = board.transformItem, key = button.dataset.flip
    if (enabled() && item) board.changeTransform(item, { [key]: !item[key] })
  }
}
for (const input of transformInputs) {
  const key = input.dataset.transform
  let editing
  input.onfocus = () => { editing = board.transformItem }
  input.onchange = () => {
    const item = board.transformItem, value = input.valueAsNumber
    if (!item || item !== editing || !enabled()) return
    if (!Number.isFinite(value) || (key !== "angle" && value <= 0)) {
      status(key === "angle" ? "Enter a rotation in degrees." : "Enter a size greater than zero.", true)
    } else if (value !== transformValue(item, key)) {
      const values = key === "angle" ? { angle: normalizedAngle(value) } : resizedLayer(item, value / item[key])
      if (Object.values(values).every(Number.isFinite)) board.changeTransform(item, values)
      else status("Enter a smaller size.", true)
    }
    input.value = transformValue(item, key)
  }
  input.onkeydown = (e) => {
    if (e.key !== "Enter" && e.key !== "Escape") return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === "Escape" && board.transformItem) input.value = transformValue(board.transformItem, key)
    board.el.focus({ preventScroll: true })
  }
}
$("browse").onclick = attempt(openPicker)
$("new-project").onclick = () => createDialog()
canvasSearch.oninput = renderCanvasPicker
canvasSearch.onkeydown = (e) => {
  const results = $("projects")
  if (!results.firstElementChild || e.isComposing) return
  if (e.key === "ArrowDown") {
    e.preventDefault()
    results.firstElementChild.focus()
  } else if (e.key === "Enter" && results.childElementCount === 1) {
    e.preventDefault()
    results.firstElementChild.click()
  }
}
$("example").onclick = attempt(example)
$("file").onchange = attempt(async (e) => {
  const files = [...e.target.files]
  e.target.value = ""
  await importFiles(files, board.last || board.center())
})
$("name-form").onsubmit = (e) => {
  e.preventDefault()
  const name = $("name").value.trim()
  if (name)
    attempt(async () => {
      await namingAction(name)
      $("naming").close()
    })()
}
document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => b.closest("dialog").close()))
$("studio").ondragover = (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault()
}
$("studio").ondrop = (e) => {
  e.preventDefault()
  if (enabled()) attempt(importFiles)([...e.dataTransfer.files], board.world(board.local(e)))
}
document.addEventListener("copy", (e) => {
  if (
    !enabled() ||
    editable(e.target) ||
    document.querySelector("dialog[open]") ||
    !board.selection
  )
    return
  const packet = remember()
  e.clipboardData?.setData("text/plain", marker + packet.id)
  e.preventDefault()
  copySelection(false, packet, true).catch((err) => status(err.message, true))
})
document.addEventListener("paste", (e) => {
  if (!enabled() || editable(e.target) || document.querySelector("dialog[open]")) return
  clearTimeout(pasteTimer)
  const saved = remembered(),
    tag = e.clipboardData?.getData("text/plain"),
    files = [...(e.clipboardData?.files || [])]
  if (saved && tag === marker + saved.id) {
    e.preventDefault()
    attempt(place)(saved, pastePoint(saved))
  } else if (files.length) {
    e.preventDefault()
    attempt(importFiles)(files, board.last || board.center())
  } else if (saved && !tag) {
    e.preventDefault()
    attempt(place)(saved, pastePoint(saved))
  }
})
function nudge(dx, dy) {
  checkpoint()
  for (const o of [...board.items, ...(board.currentFrame ? [board.currentFrame] : [])]) {
    o.x += dx
    o.y += dy
  }
  if (!board.frame) board.settle(board.items)
  changed()
}
document.addEventListener("keydown", (e) => {
  if (!enabled() || e.isComposing || document.querySelector("dialog[open]")) return
  if (board.drag?.transform) {
    if (e.key === "Escape") board.endTransform()
    e.preventDefault()
    return
  }
  if (layerPicker.open && e.key === "Escape") {
    const trigger = layerPicker.buttons.get(layerPicker.open)
    layerPicker.close()
    board.draw()
    trigger?.focus({ preventScroll: true })
    return
  }
  if (e.key === "Escape") {
    dismiss()
    board.el.focus()
    board.select()
    return
  }
  if (editable(e.target) || e.target.closest("#layer-picker, #layer-badges")) return
  const mod = e.ctrlKey || e.metaKey,
    k = e.key.toLowerCase()
  if (mod) {
    if (k === "c" && board.selection && navigator.clipboard?.write && window.ClipboardItem) {
      e.preventDefault()
      copySelection(false).catch((err) => status(err.message, true))
    }
    if (k === "z") {
      e.preventDefault()
      attempt(restoreHistory)(e.shiftKey ? redo : undo, e.shiftKey ? undo : redo)
    }
    if (k === "d" && board.selection) {
      e.preventDefault()
      run("duplicate")
    }
    if (k === "v" && remembered()) {
      clearTimeout(pasteTimer)
      pasteTimer = setTimeout(() => {
        const packet = remembered()
        if (enabled() && packet) attempt(place)(packet, pastePoint(packet))
      }, 300)
    }
    if (k === "a") {
      e.preventDefault()
      board.select(board.doc.objects.map((o) => o.id))
    }
    if (k === "k") {
      e.preventDefault()
      showCommands()
    }
    const zoom = { "=": 1.22, "+": 1.22, "-": 1 / 1.22, 0: "actual" }[k]
    if (zoom) {
      e.preventDefault()
      zoomTo(zoom)
    }
    return
  }
  if (e.altKey || e.target.closest("#layer-transform")) return
  // On a focused canvas with a selected image, typing starts its split prompt instead.
  if (e.shiftKey && (e.code === "Digit1" || e.code === "Digit2") && !(e.target === board.el && splitImage())) {
    e.preventDefault()
    zoomTo(e.code === "Digit1" ? "fit" : "selection")
    return
  }
  if (k === " " && e.target === board.el) {
    e.preventDefault()
    board.space = true
    return
  }
  if (k === "tab" && e.target === board.el && board.doc.objects.length && !e.shiftKey) {
    const index = board.doc.objects.findIndex((o) => o.id === board.selected.at(-1))
    if (index < board.doc.objects.length - 1) {
      e.preventDefault()
      board.select([board.doc.objects[index + 1].id])
    }
    return
  }
  if (k === "enter" && e.target === board.el) {
    e.preventDefault()
    if (splitImage()) submitSplit()
    else if (board.selection) run("")
    else showCommands()
    return
  }
  if (k === "delete" || k === "backspace") {
    if (board.selection) {
      e.preventDefault()
      run("delete")
    }
    return
  }
  const move = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]
  if (move && board.selection) {
    e.preventDefault()
    nudge(...move.map((v) => v * (e.shiftKey ? 10 : 1)))
    return
  }
  if (k !== "/" && e.key.length === 1 && e.target === board.el && splitImage()) {
    e.preventDefault()
    promptField.focus()
    promptField.setRangeText(e.key, promptField.value.length, promptField.value.length, "end")
    editDraft({ prompt: promptField.value })
  } else if (k === "/" || (/^[a-z]$/i.test(e.key) && e.target === board.el)) {
    e.preventDefault()
    showCommands(k === "/" ? "" : e.key)
  }
})
window.addEventListener("keyup", (e) => {
  if (e.key === " ") board.space = false
})
window.addEventListener("blur", () => {
  board.space = false
  board.endTransform()
})
window.addEventListener("beforeunload", (e) => {
  if (store.dirty || busy) {
    e.preventDefault()
    e.returnValue = ""
  }
})
document.addEventListener("visibilitychange", () => {
  if (document.hidden) store.flush().catch(() => {})
})
async function init() {
  const [presets, projects, health] = await Promise.all([
    request("/presets.json"),
    listCanvases(),
    request("/studio/health"),
  ])
  config = presets.example
  speeds = health.speeds || ["exact"]
  const requested = new URLSearchParams(location.search).get("canvas")
  const requestedExists = projects.some((p) => p.id === requested)
  const id = requestedExists ? requested : projects[0]?.id
  const project = id
    ? await request("/studio/canvases/" + id)
    : await createProject("Untitled canvas")
  splits = new Splits(board, { active: enabled, changed, checkpoint, status })
  await activate(project)
  if (requested && !requestedExists)
    status("That saved canvas is unavailable. Choose another from the canvas menu.", true)
  let last
  try {
    last = JSON.parse(localStorage.getItem("ming.last"))
  } catch {}
  if (!requested && !board.doc.objects.length && last?.id) {
    try {
      const job = await request("/studio/jobs/" + last.id)
      const src =
        "/view?" +
        new URLSearchParams({ type: "input", subfolder: "studio", filename: job.id + ".png" })
      const { im } = await board.image(src),
        s = last.settings || {}
      const obj = {
        id: uid(),
        name: s.fileName || "Room study",
        src,
        sourceJob: job.id,
        pending: job.id,
        started: last.started,
        w: im.naturalWidth,
        h: im.naturalHeight,
        x: 0,
        y: 0,
      }
      board.doc.objects.push(obj)
      obj.split = {
        count: Number(s.count) || 6,
        resolution: Number(s.resolution) || 512,
        prompt: s.plan || "",
      }
      board.fit(obj)
      board.select([obj.id])
      changed()
      await store.flush()
      localStorage.removeItem("ming.last")
      splits.poll()
    } catch {
      status("The previous run could not be restored. Your saved files remain in the studio.", true)
    }
  }
}
init().catch((err) => status(err.message + " Reopen the studio to retry.", true))
