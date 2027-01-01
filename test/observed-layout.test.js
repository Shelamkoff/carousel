import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { TrackRenderer } from '../src/TrackRenderer.js'

const originals = new Map(['document', 'HTMLElement', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame']
  .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
after(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})

class Element {
  style = { setProperty(name, value) { this[name] = value } }
  dataset = {}
  children = []
  parentNode = null
  get firstElementChild() { return this.children[0] ?? null }
  get nextElementSibling() {
    return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null
  }
  width = null
  height = 20
  cloneNode() {
    const copy = new Element()
    copy.style = { ...this.style }; copy.dataset = { ...this.dataset }; copy.height = this.height
    return copy
  }
  classList = { add() {}, remove() {}, toggle() {} }
  setAttribute() {}
  appendChild(child) { this.children.push(child); child.parentNode = this; return child }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1)
    this.parentNode = null
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove()
    for (const child of nodes) this.appendChild(child)
  }
  set innerHTML(value) { this.children.forEach(child => { child.parentNode = null }); this.children = []; this.markup = value }
  get offsetWidth() { return this.width ?? this.parentNode?.offsetWidth ?? 0 }
  get offsetHeight() { return this.height }
  get scrollHeight() { return this.height }
}
const observers = new Set(), frames = new Map()
let sequence = 0
globalThis.HTMLElement = Element
globalThis.document = { createElement: () => new Element() }
globalThis.ResizeObserver = class {
  constructor(callback) { this.callback = callback; this.targets = new Set(); observers.add(this) }
  observe(target) { this.targets.add(target) }
  disconnect() { this.targets.clear(); observers.delete(this) }
}
globalThis.requestAnimationFrame = callback => { const id = ++sequence; frames.set(id, callback); return id }
globalThis.cancelAnimationFrame = id => frames.delete(id)
const observe = () => { for (const observer of observers) observer.callback([]) }
const frame = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()) }
const slides = [{ content: 'Alpha' }, { content: 'Bravo' }]
function mount() {
  const host = new Element(); host.width = 640
  const renderer = new TrackRenderer()
  renderer.build(host, slides, { slidesPerView: 1, gap: 0 })
  return { host, renderer }
}

test('observed width changes retain the previous width and settle to the latest size', t => {
  const { host, renderer } = mount(), previous = []
  t.after(() => renderer.destroy())
  renderer.onResize(width => previous.push(width))
  host.width = 480; observe()
  host.width = 320; observe()
  frame()
  assert.equal(renderer.slideWidth, 320)
  assert.deepEqual(renderer.getSlideElements().map(slide => slide.style.width), ['320px', '320px'])
  assert.deepEqual(previous, [640])
  renderer.destroy()
})

test('destroy cancels pending observed work and leaves retired slide styles unchanged', t => {
  const { host, renderer } = mount(), retired = renderer.getSlideElements()
  t.after(() => renderer.destroy())
  host.width = 320; observe()
  renderer.destroy()
  const styles = retired.map(slide => ({ ...slide.style }))
  assert.equal(frames.size, 0)
  assert.equal(observers.size, 0)
  frame()
  assert.deepEqual(retired.map(slide => ({ ...slide.style })), styles)
  assert.equal(host.children.length, 0)
})

test('rebuild supersedes pending resize and records its synchronously measured width', t => {
  const { host, renderer } = mount(), previous = []
  t.after(() => renderer.destroy())
  renderer.onResize(width => previous.push(width))
  host.width = 320; observe()
  renderer.rebuild(slides, { slidesPerView: 2, gap: 0 })
  assert.equal(frames.size, 0)
  assert.equal(renderer.slideWidth, 160)
  observe(); frame()
  assert.deepEqual(previous, [])
  assert.deepEqual(renderer.getSlideElements().map(slide => slide.style.width), ['160px', '160px'])
  renderer.destroy()
})

test('resize delivery defers physical measurements and settles the latest author size', t => {
  const { host, renderer } = mount(), previous = []
  t.after(() => renderer.destroy())
  renderer.onResize(width => previous.push(width))
  let delivering = false
  Object.defineProperty(renderer.getViewport(), 'offsetWidth', {
    configurable: true,
    get() {
      if (delivering) throw new Error('forced layout read during ResizeObserver delivery')
      return host.offsetWidth
    },
  })
  host.width = 480
  delivering = true
  try {
    observe()
    host.width = 320
    observe()
  } finally { delivering = false }
  assert.equal(renderer.slideWidth, 640, 'observer delivery changed the committed geometry')
  assert.deepEqual(previous, [])
  frame()
  assert.equal(renderer.slideWidth, 320)
  assert.deepEqual(renderer.getSlideElements().map(slide => slide.style.width), ['320px', '320px'])
  assert.deepEqual(previous, [640])
})

test('a retired viewport observer cannot resize a successor mount', t => {
  const { host, renderer } = mount(), previous = []
  t.after(() => renderer.destroy())
  const retired = [...observers][0].callback
  renderer.build(host, slides, { slidesPerView: 1, gap: 0 })
  renderer.onResize(width => previous.push(width))
  host.width = 320
  retired([])
  frame()
  assert.equal(renderer.slideWidth, 640, 'retired observer changed successor geometry')
  assert.deepEqual(previous, [])
  observe()
  frame()
  assert.equal(renderer.slideWidth, 320)
  assert.deepEqual(previous, [640])
})

test('a retired slide observer cannot resize a rebuilt loop', t => {
  const host = new Element(); host.width = 640
  const renderer = new TrackRenderer()
  t.after(() => renderer.destroy())
  renderer.build(host, slides, { slidesPerView: 1, gap: 0, loop: true })
  const retired = [...observers][1].callback
  renderer.rebuild(slides, { slidesPerView: 1, gap: 0, loop: true })
  const previous = []
  renderer.onResize(width => previous.push(width))
  host.width = 320
  retired([])
  frame()
  assert.equal(renderer.slideWidth, 640, 'retired slide observer changed rebuilt geometry')
  assert.deepEqual(previous, [])
  observe()
  frame()
  assert.equal(renderer.slideWidth, 320)
  assert.deepEqual(previous, [640])
})

test('an already queued canceled frame cannot steal a successor mount resize', t => {
  const { host, renderer } = mount(), previous = []
  t.after(() => renderer.destroy())
  host.width = 480
  observe()
  const retired = [...frames.values()][0]
  host.width = 640
  renderer.build(host, slides, { slidesPerView: 1, gap: 0 })
  renderer.onResize(width => previous.push(width))
  host.width = 320
  observe()
  retired()
  assert.equal(renderer.slideWidth, 640, 'canceled frame applied layout to a later mount')
  assert.deepEqual(previous, [])
  host.width = 360
  observe()
  frame()
  assert.equal(renderer.slideWidth, 360)
  assert.deepEqual(renderer.getSlideElements().map(slide => slide.style.width), ['360px', '360px'])
  assert.deepEqual(previous, [640], 'only the successor frame may publish its resize')
})


test('custom copy height belongs to visible-ever slots and its current observer generation', t => {
  const host = new Element(); host.width = 640
  const renderer = new TrackRenderer()
  t.after(() => renderer.destroy())
  let fail = false
  const layout = {
    name: 'copy-height',
    visibleSlides: 2.5,
    render({ position, slides }) {
      if (fail) return []
      return slides.map(slot => ({
        offset: slot.isCopy ? (position === 0 && slot.index === 0 && slot.copy === 1 ? 300 : 2000) : slot.offset,
        size: slot.isCopy ? (position === 2 && slot.index === 0 && slot.copy === 1 ? 0 : 80) : slot.size,
      }))
    },
  }
  renderer.build(host, slides, { slidesPerView: 2.5, gap: 0, loop: true, layout })
  const originals = renderer.getSlideElements()
  const copies = renderer.getPositionElements().slice(originals.length)
  const [owned, hidden] = copies
  owned.height = 75
  hidden.height = 200
  const observer = [...observers][1]
  assert.equal(observer.targets.has(owned), true)
  assert.equal(observer.targets.has(hidden), true)

  renderer.renderPosition(0, {})
  frame()
  assert.equal(renderer.getTrack().style.height, '75px')
  renderer.renderPosition(1, {})
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '75px', 'height must not jump when an owned copy moves offscreen')
  owned.height = 35
  observer.callback([{ target: owned }]); frame()
  assert.equal(renderer.getTrack().style.height, '35px', 'owned copies can shrink')
  hidden.height = 300
  observer.callback([{ target: hidden }]); frame()
  assert.equal(renderer.getTrack().style.height, '35px', 'a never-visible copy cannot inflate the track')

  owned.height = 300
  renderer.renderPosition(2, {})
  observer.callback([{ target: owned }]); frame()
  assert.equal(renderer.getTrack().style.height, '20px', 'a zero-sized copy cannot inflate the track')
  owned.height = 35
  renderer.renderPosition(1, {})
  observer.callback([{ target: owned }]); frame()
  assert.equal(renderer.getTrack().style.height, '35px')

  assert.equal(renderer.refreshCopies(), true)
  const replacement = renderer.getPositionElements().slice(originals.length)
  const currentObserver = [...observers][1]
  assert.notEqual(currentObserver, observer)
  assert.ok(replacement.every(copy => currentObserver.targets.has(copy)))
  assert.ok(copies.every(copy => !currentObserver.targets.has(copy)))
  renderer.renderPosition(1, {})
  currentObserver.callback([]); frame()
  assert.equal(renderer.getTrack().style.height, '20px', 'the replacement generation starts with originals')
  replacement[0].height = 60
  observer.callback([{ target: owned }]); frame()
  assert.equal(renderer.getTrack().style.height, '20px', 'retired observer cannot publish copy height')
  renderer.renderPosition(0, {})
  frame()
  assert.equal(renderer.getTrack().style.height, '60px')

  fail = true
  const failures = []
  renderer.onLayoutError(name => failures.push(name))
  renderer.renderPosition(1, {})
  frame()
  assert.deepEqual(failures, ['copy-height'])
  assert.equal(renderer.getTrack().style.height, '20px', 'fallback stops using custom copy heights')

  renderer.destroy()
  currentObserver.callback([]); frame()
  assert.equal(observers.size, 0)
  assert.equal(frames.size, 0)
})


test('a detached zero-width custom carousel does not retain a copy before it can be visible', t => {
  const host = new Element(); host.width = 0
  const renderer = new TrackRenderer()
  t.after(() => renderer.destroy())
  const layout = {
    name: 'detached-copy-height',
    visibleSlides: 2.5,
    render: ({ slides }) => slides.map(slot => ({
      offset: slot.isCopy && slot.copy === 1 && slot.index === 0 ? -10 : slot.offset,
      size: slot.isCopy ? 80 : slot.size,
    })),
  }
  renderer.build(host, slides, { slidesPerView: 2.5, gap: 0, loop: true, layout })
  const copy = renderer.getPositionElements()[slides.length]
  copy.height = 100
  renderer.renderPosition(0, {})
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '20px')
  host.width = 360
  observe(); frame()
  renderer.renderPosition(0, {})
  frame()
  assert.equal(renderer.getTrack().style.height, '100px')
  renderer.destroy()
})


test('absolute track measures the fractional untransformed border box and falls back without a layout box', t => {
  const host = new Element(); host.width = 640
  host.ownerDocument = {
    createElement: () => new Element(),
    defaultView: { getComputedStyle: element => element.computed ?? {} },
  }
  const renderer = new TrackRenderer()
  t.after(() => renderer.destroy())
  renderer.build(host, slides, { slidesPerView: 1, gap: 0, loop: true })
  const [first, second] = renderer.getSlideElements()
  first.height = 100
  second.height = 100
  first.getClientRects = () => [{}]
  second.getClientRects = () => [{}]
  first.computed = { height: '100.25px', boxSizing: 'border-box' }
  second.computed = { height: '97.75px', boxSizing: 'content-box',
    paddingTop: '0.125px', paddingBottom: '0.25px', borderTopWidth: '1px', borderBottomWidth: '1px' }
  renderer.refreshLayout()
  assert.equal(renderer.getTrack().style.height, '100.25px')
  second.computed.height = '98px'
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '100.375px')
  second.getClientRects = () => []
  second.computed.height = '999px'
  first.computed.height = '99.75px'
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '100px')
  second.height = 60
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '99.75px')
  first.computed.height = 'auto'
  first.height = 80
  observe(); frame()
  assert.equal(renderer.getTrack().style.height, '80px')
})

test('viewport measurements preserve fractional used border boxes on both axes', t => {
  for (const orientation of ['horizontal', 'vertical']) {
    const host = new Element(); host.width = 360
    const vertical = orientation === 'vertical'
    let hasLayout = true
    let delivering = false
    const style = { width: '360.25px', height: '280.25px', boxSizing: 'border-box' }
    host.ownerDocument = {
      createElement: () => {
        const element = new Element()
        element.height = 280
        element.getClientRects = () => hasLayout ? [{}] : []
        return element
      },
      defaultView: { getComputedStyle: element => {
        assert.equal(delivering, false, 'layout read during ResizeObserver delivery')
        return element.className === 'carousel__viewport' ? style : {}
      } },
    }
    const renderer = new TrackRenderer()
    t.after(() => renderer.destroy())
    try {
      const resize = []
      const initial = vertical ? 280.25 : 360.25
      renderer.build(host, slides, { slidesPerView: 1, gap: 0, orientation })
      renderer.onResize(previous => resize.push(previous))
      assert.equal(renderer.viewportSize, initial)
      assert.equal(renderer.slideWidth, initial)
      const main = vertical ? 'height' : 'width'
      style[main] = (initial + .125) + 'px'
      delivering = true
      try { observe() } finally { delivering = false }
      assert.equal(renderer.viewportSize, initial)
      frame()
      assert.equal(renderer.viewportSize, initial + .125)
      assert.deepEqual(resize, [initial])
      style[main] = (initial - .125) + 'px'
      observe(); frame()
      assert.equal(renderer.viewportSize, initial - .125)
      assert.deepEqual(resize, [initial, initial + .125])

      if (vertical) {
        style.width = '360.375px'
        observe(); frame()
        assert.deepEqual(resize, [initial, initial + .125, initial - .125], 'fractional cross-axis change invalidates vertical layout')
        assert.equal(renderer.viewportSize, initial - .125)
      }

      style.boxSizing = 'content-box'
      Object.assign(style, {
        width: '357.75px', height: '277.75px',
        paddingTop: '.125px', paddingBottom: '.25px', borderTopWidth: '1px', borderBottomWidth: '1px',
        paddingLeft: '.125px', paddingRight: '.25px', borderLeftWidth: '1px', borderRightWidth: '1px',
      })
      observe(); frame()
      assert.equal(renderer.viewportSize, vertical ? 280.125 : 360.125)
      hasLayout = false
      style[main] = '999px'
      observe(); frame()
      assert.equal(renderer.viewportSize, vertical ? 280 : 360)
      hasLayout = true
      style[main] = 'auto'
      observe(); frame()
      assert.equal(renderer.viewportSize, vertical ? 280 : 360)
      style[main] = '0px'
      style.boxSizing = 'border-box'
      observe(); frame()
      assert.equal(renderer.viewportSize, vertical ? 280 : 360)
    } finally { renderer.destroy() }
  }
})
