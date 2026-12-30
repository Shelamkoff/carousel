import test from 'node:test'
import assert from 'node:assert/strict'
import { Carousel } from '../src/Carousel.js'
import { createSwipe } from '../src/plugins/swipe.js'
import { createParallax } from '../src/plugins/parallax.js'
import { createLazyLoad } from '../src/plugins/lazyload.js'
import { createDots } from '../src/plugins/dots.js'
import { createThumbnails } from '../src/plugins/thumbnails.js'
import { createArrows } from '../src/plugins/arrows.js'
import { createAutoplay } from '../src/plugins/autoplay.js'
import { createAutoScroll } from '../src/plugins/autoScroll.js'

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase()
    this.nodeType = 1
    this.localName = tag.toLowerCase()
    this.namespaceURI = 'http://www.w3.org/1999/xhtml'
    this.style = { touchAction: '', setProperty(name, value) { this[name] = value },
      getPropertyValue(name) { return this[name] ?? '' }, getPropertyPriority() { return '' },
      removeProperty(name) { const value = this[name] ?? ''; delete this[name]; return value },
    }
    this.dataset = {}
    this.attributeValues = new Map()
    this.nodes = []
    this.parentNode = null
    this.width = null
    this.listeners = new Map()
    this.classes = new Set()
    this.classList = {
      add: (...values) => values.forEach(value => this.classes.add(value)),
      remove: (...values) => values.forEach(value => this.classes.delete(value)),
      contains: value => this.classes.has(value),
      toggle: (value, enabled) => {
        if (enabled ?? !this.classes.has(value)) this.classes.add(value)
        else this.classes.delete(value)
      },
    }
  }

  get attributes() {
    const attributes = new Map(this.attributeValues)
    attributes.set('class', this.className)
    for (const [key, value] of Object.entries(this.dataset)) {
      attributes.set(`data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`, value)
    }
    return [...attributes].map(([name, value]) => ({ name, value, namespaceURI: null }))
  }
  hasAttribute(name) { return this.getAttribute(name) !== null }
  get id() { return this.getAttribute('id') ?? '' }
  set id(value) { this.setAttribute('id', value) }
  get className() { return [...this.classes].join(' ') }
  set className(value) { this.classes = new Set(value.split(' ').filter(Boolean)) }
  get childNodes() { return this.nodes }
  get children() { return this.nodes }
  get firstChild() { return this.nodes[0] ?? null }
  get firstElementChild() { return this.nodes[0] ?? null }
  get nextElementSibling() {
    return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null
  }
  get offsetWidth() { return this.width ?? this.parentNode?.offsetWidth ?? 100 }
  get offsetHeight() { return 20 }
  get scrollHeight() { return 20 }
  setAttribute(name, value) {
    this.attributeValues.set(name, String(value))
    if (name === 'class') this.className = String(value)
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value)
  }
  getAttribute(name) { return this.attributeValues.get(name) ?? null }
  removeAttribute(name) { this.attributeValues.delete(name) }

  insertBefore(node, reference) {
    node.remove()
    const at = reference ? this.nodes.indexOf(reference) : -1
    if (at < 0) this.nodes.push(node)
    else this.nodes.splice(at, 0, node)
    node.parentNode = this
    return node
  }

  appendChild(node) { return this.insertBefore(node, null) }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)) }

  remove() {
    if (!this.parentNode) return
    const index = this.parentNode.nodes.indexOf(this)
    if (index >= 0) this.parentNode.nodes.splice(index, 1)
    this.parentNode = null
  }

  replaceChildren(...nodes) {
    for (const node of [...this.nodes]) node.remove()
    nodes.forEach(node => this.appendChild(node))
  }

  set innerHTML(value) { this.replaceChildren(); this.markup = String(value) }
  get innerHTML() { return this.markup ?? '' }

  cloneNode(deep) {
    const node = new Element(this.tagName)
    node.style = { ...this.style }
    node.className = this.className
    node.dataset = { ...this.dataset }
    node.attributeValues = new Map(this.attributeValues)
    node.markup = this.markup
    if (deep) for (const child of this.nodes) node.appendChild(child.cloneNode(true))
    return node
  }

  addEventListener(type, callback, options = {}) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type).add(callback)
    options.signal?.addEventListener('abort', () => this.removeEventListener(type, callback), { once: true })
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback) }
  dispatchEvent(event) {
    event.target ??= this
    for (const callback of [...(this.listeners.get(event.type) ?? [])]) callback(event)
  }
  closest() { return null }
  setPointerCapture() {}
  releasePointerCapture() {}
  querySelector(selector) {
    if (!selector.startsWith('.')) return null
    const className = selector.slice(1)
    for (const child of this.nodes) {
      if (child.classList.contains(className)) return child
      const nested = child.querySelector(selector)
      if (nested) return nested
    }
    return null
  }
}

const clock = { now: 0, next: 0, frames: new Map() }
globalThis.HTMLElement = Element
globalThis.document = { createElement: tag => new Element(tag), createElementNS: (_namespace, tag) => new Element(tag), getElementById: () => null, querySelector: () => null, body: new Element('body') }
globalThis.window = new Element('window')
globalThis.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
globalThis.ResizeObserver = class {
  static instances = new Set()
  constructor(callback) {
    this.callback = callback
    this.constructor.instances.add(this)
  }
  observe() {}
  disconnect() { this.constructor.instances.delete(this) }
  static flush() {
    for (const instance of [...this.instances]) instance.callback([])
  }
}
globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }
const originalPerformance = globalThis.performance
globalThis.performance = { now: () => clock.now }
globalThis.requestAnimationFrame = callback => {
  const id = ++clock.next
  clock.frames.set(id, callback)
  return id
}
globalThis.cancelAnimationFrame = id => clock.frames.delete(id)

function frame(ms) {
  clock.now += ms
  const callbacks = [...clock.frames.values()]
  clock.frames.clear()
  callbacks.forEach(callback => callback(clock.now))
}

function mount(width, count, options = {}) {
  const host = new Element()
  host.width = width
  const slides = Array.from({ length: count }, (_, index) => ({ content: String(index) }))
  const carousel = new Carousel(host, slides, options)
  const root = host.children[0]
  return { host, carousel, viewport: root.children[0], track: root.children[0].children[0] }
}

function pointer(viewport, action, dx, pointerId = 1) {
  viewport.dispatchEvent({ type: 'pointerdown', pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 0 })
  window.dispatchEvent({ type: 'pointermove', pointerId, pointerType: 'touch', clientX: 100 + dx, clientY: 0, preventDefault() {} })
  window.dispatchEvent({ type: action, pointerId, pointerType: 'touch', clientX: 100 + dx, clientY: 0 })
}

test('loop fills a multi-slide viewport and replicates short loops', () => {
  const { carousel, track } = mount(300, 4, { loop: true, slidesPerView: 3, transitionDuration: 0 })
  const positions = track.children.map(slide => Number(slide.style.transform.match(/translate3d\((-?[\d.]+)px/)?.[1]))
  assert.deepEqual(positions.slice(0, 3), [0, 100, 200])
  carousel.destroy()
  const small = mount(300, 3, { loop: true, slidesPerView: 3, transitionDuration: 0 })
  assert.equal(small.track.children.length, 6)
  assert.equal(small.track.children[3].getAttribute('aria-hidden'), 'true')
  small.carousel.destroy()
})

test('a qualifying swipe advances one slide from its initial logical index', () => {
  const { carousel, viewport } = mount(100, 5, { transitionDuration: 0, plugins: [createSwipe({ threshold: 50 })] })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  pointer(viewport, 'pointerup', -60)
  assert.equal(carousel.getIndex(), 1)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].prevIndex, 0)
  assert.equal(changes[0].index, 1)
  carousel.destroy()
})

test('subthreshold drags and pointercancel restore the original slide', () => {
  const { carousel, viewport } = mount(60, 5, { transitionDuration: 0, plugins: [createSwipe({ threshold: 50 })] })
  let changes = 0
  carousel.on('slide:change', () => changes++)
  pointer(viewport, 'pointerup', -40)
  assert.equal(carousel.getIndex(), 0)
  pointer(viewport, 'pointercancel', -65)
  assert.equal(carousel.getIndex(), 0)
  assert.equal(changes, 0)
  carousel.destroy()
})

test('inserting neighboring slides retains live DOM nodes and listeners', () => {
  const { carousel, track } = mount(300, 4, { slidesPerView: 2, transitionDuration: 0 })
  const original = track.children[0]
  const input = new Element('input')
  input.value = 'kept'
  original.appendChild(input)
  let clicks = 0
  original.addEventListener('click', () => clicks++)
  carousel.addSlide({ content: 'inserted' }, 4)
  assert.equal(track.children[0], original)
  assert.equal(track.children[0].children[0], input)
  original.dispatchEvent({ type: 'click' })
  assert.equal(clicks, 1)
  carousel.destroy()
})

test('event-driven navigation cannot synchronously recurse', async () => {
  const { carousel } = mount(100, 5, { transitionDuration: 0 })
  carousel.on('slide:beforeChange', ({ toIndex }) => {
    if (toIndex === 1) carousel.goTo(3)
  })
  carousel.goTo(1)
  assert.equal(carousel.getIndex(), 1)
  await Promise.resolve()
  assert.equal(carousel.getIndex(), 3)
  carousel.destroy()
})

test('multi-slide fade fallback animates instead of teleporting', () => {
  const { carousel, track } = mount(200, 5, { slidesPerView: 2, transition: 'fade', transitionDuration: 200 })
  carousel.next()
  assert.equal(carousel.getIndex(), 0)
  frame(20)
  assert.ok(track.style.transform.includes('translate3d(-'))
  carousel.destroy()
})

test('lazyload and parallax agree on the same renderer and retain layer wrappers', () => {
  const host = new Element()
  host.width = 200
  const slides = Array.from({ length: 4 }, (_, index) => ({
    lazy: true,
    content: () => {
      const node = new Element('section')
      node.dataset.slide = String(index)
      return node
    },
  }))
  const carousel = new Carousel(host, slides, {
    loop: true,
    slidesPerView: 2,
    transitionDuration: 0,
    plugins: [createParallax(), createLazyLoad({ preload: 0 })],
  })
  const track = host.children[0].children[0].children[0]
  assert.equal(track.children[0].dataset.loaded, 'true')
  assert.ok(track.children[0].querySelector('.carousel__parallax__layer'))
  carousel.next()
  assert.equal(track.children[1].dataset.loaded, 'true')
  assert.ok(track.children[1].querySelector('.carousel__parallax__layer'))
  assert.equal(track.children[1].querySelector('.carousel__parallax__layer').children.length, 1)
  carousel.destroy()
})

test('the plugin options proxy enumerates live resolved options and stays read-only', () => {
  const plugin = {
    name: 'options-test',
    install(context) { this.options = context.options },
  }
  const { carousel } = mount(200, 3, { plugins: [plugin] })
  assert.equal({ ...plugin.options }.slidesPerView, 1)
  carousel.update({ slidesPerView: 2 })
  assert.equal({ ...plugin.options }.slidesPerView, 2)
  assert.throws(() => { plugin.options.gap = 8 }, TypeError)
  carousel.destroy()
})

test('loop dots track every visited page, including modular wraparound', () => {
  const { host, carousel } = mount(100, 5, {
    loop: true, slidesPerScroll: 2, transitionDuration: 0, plugins: [createDots()],
  })
  const dots = host.children[0].children[1]
  assert.equal(dots.children.length, 5)
  for (const [page, index] of [[1, 2], [2, 4], [3, 1], [4, 3], [0, 0]]) {
    carousel.next()
    assert.equal(carousel.getIndex(), index)
    assert.equal(dots.children[page].getAttribute('aria-current'), 'page')
  }
  carousel.destroy()
})

test('navigation arrows hide if no distinct destination exists', () => {
  const { carousel, viewport } = mount(100, 1, { loop: true, plugins: [createArrows()] })
  assert.equal(viewport.children[1].style.display, 'none')
  assert.equal(viewport.children[2].style.display, 'none')
  carousel.destroy()
})

test('autoplay retries a no-op navigation instead of stalling', async () => {
  let navigations = 0
  let secondAttempt
  const retried = new Promise(resolve => { secondAttempt = resolve })
  const plugin = createAutoplay({ interval: 1, pauseOnHover: false, pauseOnInteraction: false })
  const context = {
    getRoot: () => null,
    getSlideCount: () => 3,
    getSlidesPerView: () => 1,
    getIndex: () => 0,
    isLoop: () => true,
    on: () => () => {},
    emit: () => {},
    next: () => { if (++navigations === 2) secondAttempt() },
  }
  plugin.install(context)
  try {
    await Promise.race([
      retried,
      new Promise((_, reject) => setTimeout(() => reject(new Error('autoplay retry timeout')), 500)),
    ])
    assert.ok(navigations >= 2)
  } finally {
    plugin.destroy()
  }
})

test('hidden containers retain startIndex until their width becomes measurable', () => {
  for (const loop of [false, true]) {
    const { host, carousel } = mount(0, 5, {
      loop, slidesPerView: 2, startIndex: 3, transitionDuration: 0,
    })
    assert.equal(carousel.getIndex(), 3)
    host.width = 300
    ResizeObserver.flush()
    frame(16)
    assert.equal(carousel.getIndex(), 3)
    carousel.destroy()
  }
})

test('destroy releases a pending observed resize without mutating the retired view', () => {
  const { host, carousel, track } = mount(100, 3, { transitionDuration: 0 })
  const slide = track.children[0]
  const beforeFrames = clock.frames.size
  let resized = 0
  carousel.on('resize', () => resized++)
  host.width = 320
  ResizeObserver.flush()
  carousel.destroy()
  const widthAfterDestroy = slide.style.width
  const notificationsAfterDestroy = resized
  assert.equal(clock.frames.size, beforeFrames)
  frame(16)
  assert.equal(slide.style.width, widthAfterDestroy)
  assert.equal(resized, notificationsAfterDestroy)
  assert.equal(host.children.length, 0)
})

test('rebuild releases an old pending observed resize and keeps the new layout', () => {
  const { host, carousel, track } = mount(100, 3, { startIndex: 1, transitionDuration: 0 })
  const beforeFrames = clock.frames.size
  host.width = 320
  ResizeObserver.flush()
  carousel.update({ slidesPerView: 2 })
  const indexAfterUpdate = carousel.getIndex()
  const widthsAfterUpdate = track.children.map(slide => slide.style.width)
  assert.equal(clock.frames.size, beforeFrames)
  frame(16)
  assert.equal(carousel.getIndex(), indexAfterUpdate)
  assert.deepEqual(widthsAfterUpdate, ['160px', '160px', '160px'])
  assert.deepEqual(track.children.map(slide => slide.style.width), widthsAfterUpdate)
  carousel.destroy()
})

test('rebuild before an observed resize frame keeps the most visible loop originals interactive', () => {
  const probe = { name: 'position-probe', install(ctx) { this.context = ctx } }
  const { host, carousel, track } = mount(640, 2, {
    loop: true, slidesPerView: 2, transitionDuration: 0, plugins: [probe],
  })
  host.width = 320
  ResizeObserver.flush()
  carousel.update({ gap: 0 })
  probe.context.setPositionDrag(200)
  // At 160px per slide, original #1 at -40 exposes 120px while its inert
  // replica at 280 exposes only 40px. The original must keep that wider slot.
  assert.equal(track.children[1].style.transform, 'translate3d(-40px, 0, 0)')
  assert.equal(track.children[3].style.transform, 'translate3d(280px, 0, 0)')
  frame(16)
  assert.equal(track.children[1].style.transform, 'translate3d(-40px, 0, 0)')
  carousel.destroy()
})

test('loop replicas never replace the interactive original in view', () => {
  const probe = { name: 'position-probe', install(ctx) { this.context = ctx } }
  const { carousel, track } = mount(300, 3, {
    loop: true, slidesPerView: 3, transitionDuration: 0, plugins: [probe],
  })
  const original = track.children[0]
  const copy = track.children[3]
  let clicked = false
  original.addEventListener('click', () => { clicked = true })
  probe.context.setPositionDrag(150)
  assert.ok(original.style.transform.includes('translate3d(150px'))
  assert.ok(copy.style.transform.includes('translate3d(-150px'))
  original.dispatchEvent({ type: 'click' })
  assert.equal(clicked, true)
  carousel.destroy()
})

test('accessible region names update and CSS gap matches the layout', () => {
  const { carousel, host } = mount(300, 4, {
    ariaLabel: 'Featured products', gap: 12, transitionDuration: 0,
  })
  assert.equal(host.children[0].getAttribute('aria-label'), 'Featured products')
  assert.equal(host.children[0].style['--carousel-gap'], '12px')
  carousel.update({ ariaLabel: 'New arrivals', gap: 18 })
  assert.equal(host.children[0].getAttribute('aria-label'), 'New arrivals')
  assert.equal(host.children[0].style['--carousel-gap'], '18px')
  carousel.destroy()
})

test('reduced motion preferences suppress positional animations', () => {
  const originalMatchMedia = window.matchMedia
  window.matchMedia = query => ({
    matches: query.includes('prefers-reduced-motion'),
    addEventListener() {}, removeEventListener() {},
  })
  try {
    const { carousel } = mount(100, 4, { transitionDuration: 400 })
    carousel.next()
    assert.equal(carousel.getIndex(), 1)
    carousel.destroy()
  } finally {
    window.matchMedia = originalMatchMedia
  }
})

test('refresh re-invokes render functions and isolates their errors', () => {
  const host = new Element()
  host.width = 200
  let shouldThrow = false
  let renderCalls = 0
  const carousel = new Carousel(host, [{
    content: () => new Element('span'),
  }, {
    content: () => {
      renderCalls++
      if (shouldThrow) throw new Error('render failure')
      return new Element('span')
    },
  }], { transitionDuration: 0 })
  let failures = 0
  carousel.on('slide:error', ({ index, error }) => {
    if (index === 1 && error.message === 'render failure') failures++
  })
  shouldThrow = true
  carousel.refresh(1)
  assert.equal(renderCalls, 2)
  assert.equal(failures, 1)
  carousel.destroy()
})

test('initial render errors remain observable in console', () => {
  const original = console.error
  const messages = []
  console.error = (...args) => messages.push(args)
  try {
    const host = new Element()
    host.width = 100
    const carousel = new Carousel(host, [{
      content: () => { throw new Error('eager render failure') },
    }], { transitionDuration: 0 })
    assert.equal(messages.length, 1)
    assert.equal(messages[0][1].message, 'eager render failure')
    carousel.destroy()
  } finally {
    console.error = original
  }
})

test('visual replicas never duplicate application-owned element IDs', () => {
  const host = new Element()
  host.width = 200
  const carousel = new Carousel(host, [
    { content: () => {
      const element = new Element('div')
      element.setAttribute('id', 'slide-one-control')
      return element
    } },
    { content: () => new Element('div') },
  ], { loop: true, slidesPerView: 2, transitionDuration: 0 })
  const track = host.children[0].children[0].children[0]
  assert.equal(track.children[0].children[0].getAttribute('id'), 'slide-one-control')
  assert.match(track.children[2].children[0].getAttribute('id'), /^carousel-copy-/)
  carousel.update({ gap: 4 })
  assert.match(track.children[2].children[0].getAttribute('id'), /^carousel-copy-/)
  carousel.destroy()
})

test('breakpoint options reject nested breakpoint overrides', () => {
  const host = new Element()
  host.width = 200
  assert.throws(
    () => new Carousel(host, [{ content: 'one' }], {
      breakpoints: { 600: { breakpoints: { 1200: { gap: 10 } } } },
    }),
    TypeError,
  )
})

test('fractional multi-slide loops keep the viewport filled during wraparound', () => {
  const { carousel, track } = mount(300, 3, {
    loop: true,
    slidesPerView: 2.5,
    transitionDuration: 0,
  })
  assert.equal(track.children.length, 6)
  const logical = {
    name: 'layout-position-probe',
    install(ctx) { this.ctx = ctx },
  }
  carousel.use(logical)
  // Three 120px slides: moving 359px requires a second rendering of the
  // first visible slide to cover the rightmost 59px of the viewport.
  logical.ctx.setPositionDrag(359)
  const xs = track.children.map(el => Number.parseFloat(el.style.transform.slice(12)))
  for (let px = 0.5; px < 300; px += 1) {
    assert.ok(xs.some(x => x <= px && x + 120 >= px),
      'Uncovered pixel at ' + px + ' with slots ' + xs)
  }
  carousel.destroy()
})

test('long page swipes settle without an extra revolution', () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel, viewport } = mount(100, 5, {
    loop: true, slidesPerScroll: 2, transitionDuration: 100,
    plugins: [createSwipe({ threshold: 50 }), probe],
  })
  pointer(viewport, 'pointerup', -350)
  assert.equal(carousel.getIndex(), 4) // Visual index during an unsettled drag
  frame(120)
  assert.equal(carousel.getIndex(), 2)
  assert.equal(probe.ctx.getPosition(), 200)
  carousel.destroy()
})

test('autoplay stops on touch even if the user never changes slides', async () => {
  const autoplay = createAutoplay({
    interval: 5, pauseOnInteraction: true, pauseOnHover: false,
  })
  const { carousel, viewport } = mount(100, 5, {
    loop: true, transitionDuration: 400,
    plugins: [autoplay, createSwipe()],
  })
  try {
    await new Promise(resolve => carousel.once('transition:start', resolve))
    viewport.dispatchEvent({
      type: 'pointerdown', pointerId: 91, pointerType: 'touch',
      button: 0, isPrimary: true, clientX: 20, clientY: 20,
    })
    window.dispatchEvent({ type: 'pointerup', pointerId: 91, pointerType: 'touch' })
    assert.equal(autoplay.isActive(), false)
  } finally {
    carousel.destroy()
  }
})

test('autoplay resumes after a pointer interrupts an automatic transition', async () => {
  const autoplay = createAutoplay({
    interval: 5, pauseOnInteraction: false, pauseOnHover: false,
  })
  const { carousel, viewport } = mount(100, 5, {
    loop: true, transitionDuration: 400,
    plugins: [autoplay, createSwipe()],
  })
  try {
    const first = new Promise(resolve => carousel.once('transition:start', resolve))
    await first
    const again = new Promise(resolve => carousel.once('transition:start', resolve))
    viewport.dispatchEvent({
      type: 'pointerdown', pointerId: 92, pointerType: 'touch',
      button: 0, isPrimary: true, clientX: 40, clientY: 10,
    })
    window.dispatchEvent({ type: 'pointerup', pointerId: 92, pointerType: 'touch' })
    frame(500) // finish the gesture snap-back
    await Promise.race([
      again,
      new Promise((_, reject) => setTimeout(() => reject(new Error('autoplay stuck after pointer')), 250)),
    ])
    assert.equal(autoplay.isActive(), true)
  } finally {
    carousel.destroy()
  }
})

test('slide changes are not emitted with obsolete indexes after transition:end mutation', () => {
  const { carousel } = mount(100, 3, { transitionDuration: 0 })
  let completed = 0
  const changes = []
  carousel.on('transition:end', () => {
    completed++
    carousel.removeSlide(0)
  })
  carousel.on('slide:change', event => changes.push(event))
  carousel.goTo(1)
  assert.equal(completed, 1)
  assert.equal(carousel.getIndex(), 0)
  assert.equal(carousel.getSlide().content, '1')
  assert.equal(changes.length, 0)
  carousel.destroy()
})

test('slide:change includes metadata and thumbnail updates made in transition:end', () => {
  for (const transitionDuration of [0, 100]) {
    const { carousel } = mount(100, 3, { transitionDuration })
    const changes = []
    carousel.on('transition:end', ({ index }) => {
      carousel.updateSlide(index, { meta: { title: 'Updated' }, thumb: 'updated.jpg' })
    })
    carousel.on('slide:change', ({ index, slide }) => {
      changes.push([index, slide.meta?.title, slide.thumb])
    })
    try {
      carousel.next()
      if (transitionDuration) frame(transitionDuration)
      assert.deepEqual(changes, [[1, 'Updated', 'updated.jpg']])
    } finally {
      carousel.destroy()
    }
  }
})

test('nested plugin installation cannot overwrite an in-progress registration', () => {
  const { carousel } = mount(100, 2, { transitionDuration: 0 })
  let nestedInstalled = 0
  let nestedDestroyed = 0
  let outerDestroyed = 0
  const nested = {
    name: 'duplicate', install() { nestedInstalled++ },
    destroy() { nestedDestroyed++ },
  }
  let caught = false
  const outer = {
    name: 'duplicate',
    install() {
      try { carousel.use(nested) } catch (error) {
        caught = error.message.includes('already installed')
      }
    },
    destroy() { outerDestroyed++ },
  }
  carousel.use(outer)
  assert.equal(caught, true)
  assert.equal(nestedInstalled, 0)
  assert.equal(carousel.getPlugin('duplicate'), outer)
  carousel.destroy()
  assert.equal(outerDestroyed, 1)
  assert.equal(nestedDestroyed, 0)
})

test('destroying during plugin install always rolls back the pending plugin', () => {
  const { carousel } = mount(100, 2, { transitionDuration: 0 })
  let destroyed = 0
  const plugin = {
    name: 'self-destruct',
    install() { carousel.destroy() },
    destroy() { destroyed++ },
  }
  let rejected = false
  try { carousel.use(plugin) } catch (error) {
    rejected = error.message.includes('destroyed while installing')
  }
  assert.equal(rejected, true)
  assert.equal(destroyed, 1)
  assert.equal(carousel.getPlugin('self-destruct'), undefined)
  const next = mount(100, 2, { transitionDuration: 0 })
  next.carousel.use(plugin) // Ownership of the failed install was released.
  next.carousel.destroy()
  assert.equal(destroyed, 2)
})

test.after(() => { globalThis.performance = originalPerformance })

test('fractional finite pages expose a stable final index and no further navigation', () => {
  const { carousel } = mount(280, 5, { slidesPerView: 2.8, transitionDuration: 0 })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  carousel.goTo(3)
  assert.equal(carousel.getIndex(), 3)
  assert.equal(carousel.getSlide().content, '3')
  carousel.next()
  carousel.next()
  assert.equal(changes.length, 1)
  carousel.destroy()
})

test('repeating an animated destination preserves alignment and completion events', () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 5, { transitionDuration: 500, plugins: [probe] })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  carousel.goTo(1)
  frame(170)
  assert.equal(carousel.getIndex(), 1)
  carousel.goTo(1)
  frame(600)
  assert.equal(probe.ctx.getPosition(), 100)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].prevIndex, 0)
  assert.equal(changes[0].index, 1)
  carousel.destroy()
})

test('cancelling a finite transition back to its origin settles without a false slide change', () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 5, { transitionDuration: 500, plugins: [probe] })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  carousel.goTo(1)
  frame(50)
  assert.equal(carousel.getIndex(), 0)
  carousel.prev()
  frame(600)
  assert.equal(probe.ctx.getPosition(), 0)
  assert.deepEqual(changes, [])
  carousel.destroy()
})

test('retargeting a finite transition to its visible index notifies the settled destination', () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 5, { transitionDuration: 500, plugins: [probe] })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  carousel.goTo(3)
  frame(70)
  assert.equal(carousel.getIndex(), 1)
  carousel.goTo(1)
  frame(600)
  assert.equal(probe.ctx.getPosition(), 100)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].prevIndex, 0)
  assert.equal(changes[0].index, 1)
  carousel.destroy()
})

test('consecutive observed resizes during navigation retain the initial coordinate system', () => {
  const { host, carousel } = mount(100, 6, { transitionDuration: 600 })
  carousel.goTo(3)
  host.width = 400
  ResizeObserver.flush()
  frame(20)
  host.width = 800
  ResizeObserver.flush()
  frame(20)
  frame(700)
  assert.equal(carousel.getIndex(), 3)
  carousel.destroy()
})

test('large loop scroll steps retain their modular destination before addition', () => {
  const { carousel } = mount(100, 5, {
    loop: true, slidesPerScroll: Number.MAX_SAFE_INTEGER, transitionDuration: 0,
  })
  try {
    carousel.goTo(2)
    carousel.next()
    assert.equal(carousel.getIndex(), 3)
    carousel.prev()
    assert.equal(carousel.getIndex(), 2)
  } finally {
    carousel.destroy()
  }
})

test('malformed breakpoint overrides are rejected before cloning normalizes them', () => {
  for (const override of [null, 1, [], 'unexpected']) {
    const host = new Element()
    host.width = 200
    assert.throws(() => new Carousel(host, [{ content: 'one' }], {
      breakpoints: { 600: override },
    }), TypeError)
  }
  const { carousel } = mount(200, 2)
  try {
    assert.throws(() => carousel.update({ breakpoints: { 600: null } }), TypeError)
    assert.equal(carousel.getIndex(), 0)
  } finally {
    carousel.destroy()
  }
})

test('off removes persistent and independent once registrations of the original handler on that event', () => {
  const { carousel } = mount(100, 2, { transitionDuration: 0 })
  const calls = []
  const handler = event => calls.push(event.index)
  const other = []
  try {
    carousel.on('slide:change', handler)
    const stale = carousel.once('slide:change', handler)
    carousel.once('slide:change', handler)
    carousel.once('transition:end', handler)
    carousel.once('slide:change', ({ index }) => other.push(index))
    carousel.off('slide:change', handler)
    carousel.goTo(1)
    assert.deepEqual(calls, [1], 'removing one event keeps the other event subscription')
    assert.deepEqual(other, [1], 'an unrelated listener stays subscribed')
    carousel.once('slide:change', handler)
    stale()
    carousel.goTo(0)
    carousel.goTo(1)
    assert.deepEqual(calls, [1, 0], 'a stale disposer cannot cancel a later one-time registration')
  } finally { carousel.destroy() }
})

test('one once disposer retires only its own pending callback inside the active event batch', () => {
  const { carousel } = mount(100, 2, { transitionDuration: 0 })
  const indices = []
  const handler = ({ index }) => indices.push(index)
  try {
    let dispose
    carousel.on('slide:change', () => dispose())
    dispose = carousel.once('slide:change', handler)
    carousel.once('slide:change', handler)
    carousel.goTo(1)
    carousel.goTo(0)
    assert.deepEqual(indices, [1])
  } finally { carousel.destroy() }
})

test('once callbacks remain single-use when a preceding listener emits recursively', () => {
  const probe = { name: 'event-probe', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 2, { transitionDuration: 0, plugins: [probe] })
  let nested = false
  let publicCalls = 0
  let pluginCalls = 0
  carousel.on('resize', () => {
    if (nested) return
    nested = true
    probe.ctx.emit('resize', { slidesPerView: 1 })
  })
  carousel.once('resize', () => publicCalls++)
  probe.ctx.once('resize', () => pluginCalls++)
  try {
    carousel.update({ gap: 1 })
    assert.equal(publicCalls, 1)
    assert.equal(pluginCalls, 1)
  } finally {
    carousel.destroy()
  }
})

test('tapping a settled fractional last page does not lock subsequent page navigation', () => {
  const { carousel, viewport } = mount(280, 5, {
    slidesPerView: 2.8, slidesPerScroll: 2, transitionDuration: 500,
    plugins: [createSwipe()],
  })
  try {
    carousel.goTo(3)
    frame(600)
    assert.equal(carousel.getIndex(), 3)
    pointer(viewport, 'pointerup', 0)
    carousel.prev()
    frame(600)
    assert.equal(carousel.getIndex(), 1)
  } finally {
    carousel.destroy()
  }
})

test('touch interruption consumes pending resize before starting gesture coordinates', () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel, viewport, host } = mount(100, 6, {
    transitionDuration: 600, plugins: [createSwipe(), probe],
  })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  try {
    carousel.goTo(3)
    host.width = 400
    ResizeObserver.flush()
    frame(80)
    const indexAtInterruption = carousel.getIndex()
    assert.equal(indexAtInterruption, 1)
    pointer(viewport, 'pointerup', 0)
    frame(700)
    assert.equal(carousel.getIndex(), indexAtInterruption)
    assert.equal(probe.ctx.getPosition(), indexAtInterruption * probe.ctx.getStep())
    assert.deepEqual(changes, [])
    pointer(viewport, 'pointerup', -60)
    frame(700)
    assert.equal(carousel.getIndex(), indexAtInterruption + 1)
    assert.equal(changes.length, 1)
  } finally {
    carousel.destroy()
  }
})

test('a qualifying swipe after pending resize uses the rescaled gesture origin', () => {
  const { carousel, viewport, host } = mount(100, 6, {
    transitionDuration: 600, plugins: [createSwipe()],
  })
  const changes = []
  carousel.on('slide:change', event => changes.push(event))
  try {
    carousel.goTo(3)
    host.width = 400
    ResizeObserver.flush()
    frame(80)
    assert.equal(carousel.getIndex(), 1)
    pointer(viewport, 'pointerup', -60)
    frame(700)
    assert.equal(carousel.getIndex(), 2)
    assert.equal(changes.length, 1)
    assert.equal(changes[0].prevIndex, 1)
    assert.equal(changes[0].index, 2)
  } finally {
    carousel.destroy()
  }
})

for (const [transition, count] of [['stairs', 8], ['pixel', 64], ['curtain', 2]]) {
  test(`${transition} commits a fractional loop destination only while the viewport is fully covered`, () => {
    const { carousel, viewport } = mount(300, 5, {
      loop: true, slidesPerView: 2.5, transition, transitionDuration: 200,
    })
    const events = []
    carousel.on('transition:start', () => events.push('start'))
    carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
    carousel.on('slide:change', ({ index, prevIndex }) => events.push(`change:${prevIndex}:${index}`))
    try {
      carousel.goTo(3)
      const overlay = viewport.querySelector('.carousel__transition')
      assert.ok(overlay)
      assert.equal(overlay.dataset.transition, transition)
      assert.equal(overlay.children.length, count)
      assert.equal(overlay.getAttribute('aria-hidden'), 'true')
      assert.equal(overlay.inert, true)
      assert.equal(overlay.style.pointerEvents, 'none')
      assert.equal(carousel.getIndex(), 0)
      frame(99)
      assert.equal(carousel.getIndex(), 0)
      frame(1)
      assert.equal(carousel.getIndex(), 3)
      for (const panel of overlay.children) {
        assert.equal(panel.style.opacity, '1')
        assert.equal(panel.style.transform, 'translate3d(0%, 0%, 0)')
      }
      assert.deepEqual(events, ['start'])
      frame(100)
      assert.equal(viewport.querySelector('.carousel__transition'), null)
      assert.deepEqual(events, ['start', 'end:3', 'change:0:3'])
    } finally {
      carousel.destroy()
    }
  })

  test(`${transition} has no decorative work at zero duration or with reduced motion`, () => {
    const matchMedia = window.matchMedia
    try {
      for (const reduced of [false, true]) {
        window.matchMedia = query => ({
          matches: reduced && query.includes('prefers-reduced-motion'),
          addEventListener() {}, removeEventListener() {},
        })
        const before = clock.frames.size
        const { carousel, viewport } = mount(100, 4, {
          transition, transitionDuration: reduced ? 500 : 0,
        })
        let completed = 0
        carousel.on('transition:end', () => completed++)
        carousel.goTo(2)
        assert.equal(carousel.getIndex(), 2)
        assert.equal(viewport.querySelector('.carousel__transition'), null)
        assert.equal(completed, 1)
        assert.equal(clock.frames.size, before)
        carousel.destroy()
      }
    } finally {
      window.matchMedia = matchMedia
    }
  })

  test(`${transition} retires its timeline after update, destroy, or touch takeover`, () => {
    for (const action of ['update', 'destroy', 'touch-before', 'touch-after']) {
      const before = clock.frames.size
      const { carousel, viewport } = mount(100, 5, {
        transition, transitionDuration: 200, plugins: [createSwipe()],
      })
      let completed = 0
      let changes = 0
      carousel.on('transition:end', () => completed++)
      carousel.on('slide:change', () => changes++)
      carousel.goTo(3)
      frame(action === 'touch-after' ? 120 : 50)
      const visible = carousel.getIndex()
      if (action === 'update') carousel.update({ gap: 3 })
      else if (action === 'destroy') carousel.destroy()
      else pointer(viewport, 'pointerup', 0)
      assert.equal(viewport.querySelector('.carousel__transition'), null)
      frame(300)
      assert.equal(completed, 0)
      assert.equal(changes, 0)
      if (action !== 'destroy') assert.equal(carousel.getIndex(), visible)
      carousel.destroy()
      assert.equal(clock.frames.size, before)
    }
  })

  test(`${transition} settles the intended partial page exactly once when its viewport resizes`, () => {
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    const { carousel, host, viewport } = mount(280, 5, {
      slidesPerView: 2.8, transition, transitionDuration: 200, plugins: [probe],
    })
    const events = []
    carousel.on('resize', () => events.push('resize'))
    carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
    carousel.on('slide:change', ({ index }) => events.push(`change:${index}`))
    try {
      carousel.goTo(3)
      frame(50)
      host.width = 560
      ResizeObserver.flush()
      frame(16)
      assert.equal(viewport.querySelector('.carousel__transition'), null)
      assert.equal(carousel.getIndex(), 3)
      assert.ok(Math.abs(probe.ctx.getPosition() - 440) < 0.001)
      assert.deepEqual(events, ['resize', 'end:3', 'change:3'])
      frame(300)
      assert.deepEqual(events, ['resize', 'end:3', 'change:3'])
    } finally {
      carousel.destroy()
    }
  })
}

for (const transition of ['stairs', 'pixel', 'curtain']) {
  test(`${transition} keeps the commit frame covered until incoming parallax is synchronized`, () => {
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    const { carousel, viewport, track } = mount(100, 5, {
      transition, transitionDuration: 200, plugins: [createParallax(), probe],
    })
    try {
      const incoming = track.children[4].querySelector('.carousel__parallax__layer')
      carousel.goTo(4)
      frame(110)
      assert.equal(probe.ctx.getPosition(), 400)
      assert.equal(incoming.style.transform, 'translateX(0%)', 'parallax now updates in the commit frame itself')
      const overlay = viewport.querySelector('.carousel__transition')
      for (const panel of overlay.children) {
        assert.equal(panel.style.transform, 'translate3d(0%, 0%, 0)')
        assert.equal(panel.style.opacity, '1')
      }
      frame(16)
      assert.equal(incoming.style.transform, 'translateX(0%)')
      assert.ok(overlay.children.some(panel => panel.style.opacity !== '1'
        || panel.style.transform !== 'translate3d(0%, 0%, 0)'))
      frame(74)
      assert.equal(viewport.querySelector('.carousel__transition'), null)
      assert.equal(carousel.getIndex(), 4)
    } finally {
      carousel.destroy()
    }
  })
}

test('a decorative transition timer fallback synchronizes parallax without waiting for another frame', { timeout: 1000 }, async () => {
  const { carousel, viewport, track } = mount(100, 5, {
    transition: 'pixel', transitionDuration: 5, plugins: [createParallax()],
  })
  try {
    const completed = new Promise(resolve => carousel.once('transition:end', resolve))
    carousel.goTo(4)
    await completed
    assert.equal(carousel.getIndex(), 4)
    assert.equal(viewport.querySelector('.carousel__transition'), null)
    assert.equal(track.children[4].querySelector('.carousel__parallax__layer').style.transform, 'translateX(0%)')
  } finally {
    carousel.destroy()
  }
})

for (const transition of ['slide', 'fade']) {
  for (const scenario of [
    { name: 'finite final slide', slidesPerView: 1, loop: false, target: 4, widths: [200] },
    { name: 'finite final slide after growing', slidesPerView: 1, loop: false, target: 4, widths: [800, 200] },
    { name: 'fractional finite final page', slidesPerView: 2.8, loop: false, target: 3, widths: [200] },
    { name: 'fractional loop destination', slidesPerView: 2.5, loop: true, target: 4, widths: [800, 200] },
  ]) {
    test(`${transition} retains its ${scenario.name} when a pending resize shrinks the viewport`, { timeout: 1000 }, async () => {
      const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
      const { host, carousel } = mount(400, 5, {
        transition, transitionDuration: 120, plugins: [probe],
        slidesPerView: scenario.slidesPerView, loop: scenario.loop,
      })
      const events = []
      carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
      carousel.on('resize', () => events.push('resize'))
      carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
      carousel.on('slide:change', ({ index, prevIndex }) => events.push(`change:${prevIndex}:${index}`))
      try {
        const completed = new Promise(resolve => carousel.once('transition:end', resolve))
        carousel.goTo(scenario.target)
        for (const width of scenario.widths) {
          host.width = width
          ResizeObserver.flush()
          frame(16)
        }
        frame(200)
        // Single-slide fade completes through its CSS fallback timer.
        await completed
        assert.equal(carousel.getIndex(), scenario.target)
        const expectedPosition = (scenario.loop
          ? scenario.target
          : Math.min(scenario.target, 5 - scenario.slidesPerView)) * probe.ctx.getStep()
        assert.ok(Math.abs(probe.ctx.getPosition() - expectedPosition) < 0.001)
        frame(200)
        assert.deepEqual(events, [
          `start:${scenario.target}`, 'resize', `end:${scenario.target}`, `change:0:${scenario.target}`,
        ])
      } finally {
        carousel.destroy()
      }
    })
  }
}

for (const slidesPerView of [1, 2.8]) {
  test(`snap-back retains its final page after a pending shrink with slidesPerView ${slidesPerView}`, () => {
    const target = Math.ceil(5 - slidesPerView)
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    const { host, carousel } = mount(400, 5, {
      startIndex: target, slidesPerView, transitionDuration: 120, plugins: [probe],
    })
    const events = []
    carousel.on('resize', () => events.push('resize'))
    carousel.on('transition:end', () => events.push('end'))
    carousel.on('slide:change', () => events.push('change'))
    try {
      probe.ctx.setPositionDrag(probe.ctx.getPosition() - 30)
      probe.ctx.snapBack(target)
      host.width = 200
      ResizeObserver.flush()
      frame(16)
      frame(200)
      assert.equal(carousel.getIndex(), target)
      assert.ok(Math.abs(probe.ctx.getPosition() - (5 - slidesPerView) * probe.ctx.getStep()) < 0.001)
      assert.deepEqual(events, ['resize'])
    } finally {
      carousel.destroy()
    }
  })
}

test('a pending shrink handler can update or destroy without publishing obsolete navigation events', () => {
  for (const action of ['update', 'destroy']) {
    const { host, carousel } = mount(400, 5, { transitionDuration: 120 })
    const events = []
    carousel.on('transition:end', () => events.push('end'))
    carousel.on('slide:change', () => events.push('change'))
    carousel.once('resize', () => {
      if (action === 'update') carousel.update({ gap: 2 })
      else carousel.destroy()
    })
    try {
      carousel.goTo(4)
      host.width = 200
      ResizeObserver.flush()
      frame(16)
      frame(200)
      assert.deepEqual(events, [])
      if (action === 'update') assert.equal(carousel.getIndex(), 4)
    } finally {
      carousel.destroy()
    }
  }
})

for (const scenario of [
  { name: 'finite navigation', loop: false, transition: 'slide', duration: 0 },
  { name: 'loop navigation', loop: true, transition: 'slide', duration: 0 },
  { name: 'decorative navigation', loop: false, transition: 'pixel', duration: 180 },
]) {
  test(`render-triggered ${scenario.name} waits for the rebuilt geometry`, async () => {
    const host = new Element()
    host.width = 100
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    let carousel
    let calls = 0
    const slides = [
      { content: () => {
        if (++calls === 2) carousel.goTo(1)
        return new Element('article')
      } },
      ...Array.from({ length: 3 }, (_, index) => ({ content: String(index + 1) })),
    ]
    carousel = new Carousel(host, slides, {
      slidesPerView: 2, gap: 10, loop: scenario.loop, transition: scenario.transition,
      transitionDuration: scenario.duration, plugins: [probe],
    })
    const events = []
    carousel.on('resize', () => events.push('resize'))
    carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
    carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
    carousel.on('slide:change', ({ index, prevIndex }) => events.push(`change:${prevIndex}:${index}`))
    try {
      carousel.refresh()
      const eventsAfterUpdate = [...events]
      await Promise.resolve()
      frame(200)
      assert.equal(carousel.getIndex(), 1)
      assert.equal(probe.ctx.getStep(), 55)
      assert.equal(probe.ctx.getPosition(), 55)
      assert.equal(calls, 2, 'deferred navigation must not rebuild slide content again')
      assert.deepEqual(eventsAfterUpdate, ['resize'])
      assert.deepEqual(events, ['resize', 'start:1', 'end:1', 'change:0:1'])
    } finally {
      carousel.destroy()
    }
  })
}

test('navigation from a render error waits for the rebuilt geometry', async () => {
  const host = new Element()
  host.width = 100
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  let calls = 0
  const carousel = new Carousel(host, [
    { content: () => {
      if (++calls === 2) throw new Error('refresh failed')
      return new Element('article')
    } },
    { content: 'Second' }, { content: 'Third' }, { content: 'Fourth' },
  ], { slidesPerView: 2, transitionDuration: 0, plugins: [probe] })
  const events = []
  carousel.on('slide:error', () => { events.push('error'); carousel.goTo(1) })
  carousel.on('resize', () => events.push('resize'))
  carousel.on('slide:change', ({ index }) => events.push(`change:${index}`))
  try {
    carousel.refresh()
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 1)
    assert.equal(probe.ctx.getPosition(), 50)
    assert.deepEqual(events, ['error', 'resize', 'change:1'])
  } finally {
    carousel.destroy()
  }
})

test('nested rebuilds defer the last navigation request until the newest layout is ready', async () => {
  const host = new Element()
  host.width = 300
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  let carousel
  let calls = 0
  carousel = new Carousel(host, [
    { content: () => {
      if (++calls === 2) {
        carousel.goTo(1)
        carousel.update({ slidesPerView: 3, gap: 6 })
      }
      return new Element('article')
    } },
    ...Array.from({ length: 4 }, (_, index) => ({ content: String(index + 1) })),
  ], { slidesPerView: 2, transitionDuration: 0, plugins: [probe] })
  const events = []
  carousel.on('resize', () => { events.push('resize'); carousel.goTo(2) })
  carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
  carousel.on('slide:change', ({ index }) => events.push(`change:${index}`))
  try {
    carousel.refresh()
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 2)
    assert.equal(probe.ctx.getStep(), 102)
    assert.equal(probe.ctx.getPosition(), 204)
    assert.equal(calls, 3)
    assert.deepEqual(events, ['resize', 'start:2', 'change:2'])
  } finally {
    carousel.destroy()
  }
})

test('destroy during a render callback cancels its queued navigation', async () => {
  const host = new Element()
  host.width = 100
  let carousel
  let calls = 0
  carousel = new Carousel(host, [
    { content: () => {
      if (++calls === 2) {
        carousel.goTo(1)
        carousel.destroy()
      }
      return new Element('article')
    } },
    { content: 'Second' }, { content: 'Third' },
  ], { slidesPerView: 2, transitionDuration: 0 })
  const events = []
  carousel.on('transition:start', () => events.push('start'))
  carousel.on('slide:change', () => events.push('change'))
  try {
    carousel.refresh()
    await Promise.resolve()
    assert.equal(host.children.length, 0)
    assert.deepEqual(events, [])
  } finally {
    carousel.destroy()
  }
})

test('a rebuild inside beforeChange retains the outer navigation batch', async () => {
  const { carousel } = mount(100, 4, { transitionDuration: 0 })
  const events = []
  carousel.on('slide:beforeChange', ({ toIndex }) => {
    if (toIndex === 1) carousel.update({ slidesPerView: 2 })
  })
  carousel.on('slide:beforeChange', ({ toIndex }) => {
    if (toIndex === 1) carousel.goTo(2)
  })
  carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
  carousel.on('slide:change', ({ index }) => events.push(`change:${index}`))
  try {
    carousel.goTo(1)
    assert.equal(carousel.getIndex(), 0)
    assert.deepEqual(events, [])
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 2)
    assert.deepEqual(events, ['start:2', 'change:2'])
  } finally {
    carousel.destroy()
  }
})

for (const target of [0, 2]) {
  test(`a newer navigation to ${target} supersedes the request queued during a rebuild`, async () => {
    const host = new Element()
    host.width = 100
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    let carousel
    let calls = 0
    carousel = new Carousel(host, [
      { content: () => {
        if (++calls === 2) carousel.goTo(1)
        return new Element('article')
      } },
      { content: 'Second' }, { content: 'Third' }, { content: 'Fourth' },
    ], { transitionDuration: 0, plugins: [probe] })
    const changes = []
    carousel.on('slide:change', ({ index }) => changes.push(index))
    try {
      carousel.update({ slidesPerView: 2 })
      carousel.goTo(target)
      assert.equal(carousel.getIndex(), target)
      await Promise.resolve()
      assert.equal(carousel.getIndex(), target)
      assert.equal(probe.ctx.getPosition(), target * probe.ctx.getStep())
      assert.deepEqual(changes, target === 0 ? [] : [target])
    } finally {
      carousel.destroy()
    }
  })
}

for (const [action, target] of [['next', 4], ['prev', 2]]) {
  test(`${action} from an inserted slide renderer uses the preserved current slide`, async () => {
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    const { carousel } = mount(100, 5, { startIndex: 2, transitionDuration: 0, plugins: [probe] })
    const changes = []
    carousel.on('slide:change', ({ index, prevIndex }) => changes.push({ index, prevIndex }))
    try {
      carousel.addSlide({ content: () => {
        carousel[action]()
        return new Element('article')
      } }, 0)
      assert.equal(carousel.getIndex(), 3)
      await Promise.resolve()
      assert.equal(carousel.getIndex(), target)
      assert.equal(probe.ctx.getPosition(), target * probe.ctx.getStep())
      assert.deepEqual(changes, [{ index: target, prevIndex: 3 }])
    } finally {
      carousel.destroy()
    }
  })
}

for (const [action, target, changes] of [['next', 3, [3]], ['prev', 1, [3, 1]]]) {
  test(`${action} from beforeChange keeps its existing event-batch target semantics`, async () => {
    const { carousel } = mount(100, 5, { startIndex: 2, transitionDuration: 0 })
    const actual = []
    carousel.on('slide:beforeChange', ({ toIndex }) => {
      if (toIndex === 3) carousel[action]()
    })
    carousel.on('slide:change', ({ index }) => actual.push(index))
    try {
      carousel.goTo(3)
      await Promise.resolve()
      assert.equal(carousel.getIndex(), target)
      assert.deepEqual(actual, changes)
    } finally {
      carousel.destroy()
    }
  })
}

test('resize callbacks resolve relative targets from their already normalized layout', async () => {
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 5, { startIndex: 3, transitionDuration: 0, plugins: [probe] })
  const changes = []
  carousel.on('slide:change', ({ index }) => changes.push(index))
  carousel.once('resize', () => {
    carousel.prev()
    carousel.update({ slidesPerView: 4 })
  })
  try {
    carousel.update({ gap: 4 })
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 1)
    assert.equal(probe.ctx.getPosition(), probe.ctx.getStep())
    assert.deepEqual(changes, [])
  } finally {
    carousel.destroy()
  }
})

function observeTransitionLifecycle(carousel) {
  const events = []
  const errors = []
  carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
  carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
  carousel.on('slide:change', ({ index, prevIndex }) => events.push(`change:${prevIndex}:${index}`))
  carousel.on('transition:error', ({ name, error }) => {
    events.push(`error:${name}`)
    errors.push(error)
  })
  return { events, errors }
}

for (const action of ['update', 'destroy']) {
  test(`custom transition creation can ${action} before its late factory result is published`, () => {
    const pending = clock.frames.size
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    let carousel
    let container
    let cleaned = 0
    const renders = []
    const transition = {
      name: `create-${action}`,
      create(context) {
        container = context.container
        container.appendChild(new Element('div'))
        if (action === 'update') carousel.update({ slidesPerView: 2, gap: 10, transition: 'slide' })
        else carousel.destroy()
        return { render(progress) { renders.push(progress) }, destroy() { cleaned++ } }
      },
    }
    const mounted = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
    carousel = mounted.carousel
    const { events, errors } = observeTransitionLifecycle(carousel)
    try {
      carousel.goTo(3)
      frame(300)
      assert.equal(cleaned, 1)
      assert.deepEqual(renders, [])
      assert.equal(container.parentNode, null)
      assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
      assert.equal(probe.ctx.getPosition(), 0)
      assert.deepEqual(events, ['start:3'])
      assert.deepEqual(errors, [])
      assert.equal(clock.frames.size, pending)
      if (action === 'update') {
        assert.equal(carousel.getIndex(), 0)
        assert.equal(probe.ctx.getStep(), 55)
      } else assert.equal(mounted.host.children.length, 0)
    } finally {
      carousel.destroy()
    }
  })
}

for (const action of ['update', 'destroy']) {
  test(`custom transition midpoint rendering can ${action} without committing its retired destination`, () => {
    const pending = clock.frames.size
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    let carousel
    let cleaned = 0
    const renders = []
    const transition = {
      name: `midpoint-${action}`,
      create() {
        return {
          render(progress) {
            renders.push(progress)
            if (progress !== 0.5) return
            if (action === 'update') carousel.update({ slidesPerView: 2, gap: 10, transition: 'slide' })
            else carousel.destroy()
          },
          destroy() { cleaned++ },
        }
      },
    }
    const mounted = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
    carousel = mounted.carousel
    const { events, errors } = observeTransitionLifecycle(carousel)
    try {
      carousel.goTo(3)
      frame(100)
      frame(300)
      assert.deepEqual(renders, [0, 0.5])
      assert.equal(cleaned, 1)
      assert.equal(probe.ctx.getPosition(), 0)
      assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
      assert.deepEqual(events, ['start:3'])
      assert.deepEqual(errors, [])
      assert.equal(clock.frames.size, pending)
      if (action === 'update') {
        assert.equal(carousel.getIndex(), 0)
        assert.equal(probe.ctx.getStep(), 55)
      } else assert.equal(mounted.host.children.length, 0)
    } finally {
      carousel.destroy()
    }
  })
}

for (const phase of ['create', 'midpoint', 'final']) {
  test(`custom transition ${phase} failures release resources and settle the current target once`, () => {
    const pending = clock.frames.size
    const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
    const failure = new Error(`${phase} failed`)
    let cleaned = 0
    const transition = {
      name: `throw-${phase}`,
      create({ container }) {
        container.appendChild(new Element('div'))
        if (phase === 'create') throw failure
        return {
          render(progress) {
            if (progress === (phase === 'midpoint' ? 0.5 : 1)) throw failure
          },
          destroy() { cleaned++ },
        }
      },
    }
    const { carousel, viewport } = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
    const { events, errors } = observeTransitionLifecycle(carousel)
    try {
      assert.doesNotThrow(() => carousel.goTo(3))
      frame(100)
      frame(100)
      frame(300)
      assert.equal(carousel.getIndex(), 3)
      assert.equal(probe.ctx.getPosition(), 300)
      assert.equal(cleaned, phase === 'create' ? 0 : 1)
      assert.equal(viewport.querySelector('.carousel__transition'), null)
      assert.deepEqual(errors, [failure])
      assert.deepEqual(events, [`start:3`, `error:throw-${phase}`, 'end:3', 'change:0:3'])
      assert.equal(clock.frames.size, pending)
    } finally {
      carousel.destroy()
    }
  })
}

test('custom transition error listeners can update the layout before fallback settlement', () => {
  const pending = clock.frames.size
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const failure = new Error('midpoint failed')
  let cleaned = 0
  const transition = {
    name: 'error-listener-update',
    create() {
      return {
        render(progress) { if (progress === 0.5) throw failure },
        destroy() { cleaned++ },
      }
    },
  }
  const { carousel, viewport } = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
  const { events, errors } = observeTransitionLifecycle(carousel)
  carousel.on('transition:error', () => carousel.update({ slidesPerView: 2, gap: 10, transition: 'slide' }))
  try {
    carousel.goTo(3)
    frame(100)
    frame(300)
    assert.equal(carousel.getIndex(), 0)
    assert.equal(probe.ctx.getPosition(), 0)
    assert.equal(probe.ctx.getStep(), 55)
    assert.equal(cleaned, 1)
    assert.equal(viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(errors, [failure])
    assert.deepEqual(events, ['start:3', 'error:error-listener-update'])
    assert.equal(clock.frames.size, pending)
  } finally {
    carousel.destroy()
  }
})

test('custom transition cleanup failures during cancellation never complete the cancelled navigation', () => {
  const pending = clock.frames.size
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  const failure = new Error('cleanup failed')
  let cleaned = 0
  const transition = {
    name: 'throw-cleanup',
    create() {
      return { render() {}, destroy() { cleaned++; throw failure } }
    },
  }
  const { carousel, viewport } = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
  const { events, errors } = observeTransitionLifecycle(carousel)
  try {
    carousel.goTo(3)
    frame(50)
    assert.doesNotThrow(() => carousel.update({ gap: 5, transition: 'slide' }))
    frame(300)
    assert.equal(carousel.getIndex(), 0)
    assert.equal(probe.ctx.getPosition(), 0)
    assert.equal(probe.ctx.getStep(), 105)
    assert.equal(cleaned, 1)
    assert.equal(viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(errors, [failure])
    assert.deepEqual(events, ['start:3', 'error:throw-cleanup'])
    assert.equal(clock.frames.size, pending)
  } finally {
    carousel.destroy()
  }
})

test('custom transition cancellation cleanup preserves a nested update and its next request', async () => {
  const pending = clock.frames.size
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  let carousel
  let cleaned = 0
  const transition = {
    name: 'cancel-update-next',
    create() {
      return {
        render() {},
        destroy() {
          if (++cleaned !== 1) return
          carousel.update({ gap: 20, transition: 'slide', transitionDuration: 0 })
          carousel.next()
        },
      }
    },
  }
  const mounted = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
  carousel = mounted.carousel
  const { events, errors } = observeTransitionLifecycle(carousel)
  try {
    carousel.goTo(3)
    frame(50)
    carousel.update({ gap: 5 })
    await Promise.resolve()
    frame(300)
    assert.equal(cleaned, 1)
    assert.equal(probe.ctx.getStep(), 120)
    assert.equal(carousel.getIndex(), 1)
    assert.equal(probe.ctx.getPosition(), 120)
    assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(events, ['start:3', 'start:1', 'end:1', 'change:0:1'])
    assert.deepEqual(errors, [])
    assert.equal(clock.frames.size, pending)
  } finally {
    carousel.destroy()
  }
})

test('custom transition completion cleanup can replace the layout and navigate without an obsolete completion', async () => {
  const pending = clock.frames.size
  const probe = { name: 'position-probe', install(ctx) { this.ctx = ctx } }
  let carousel
  let cleaned = 0
  const transition = {
    name: 'complete-update-navigation',
    create() {
      return {
        render() {},
        destroy() {
          if (++cleaned !== 1) return
          carousel.update({ gap: 20, transition: 'slide', transitionDuration: 0 })
          carousel.goTo(4)
        },
      }
    },
  }
  const mounted = mount(100, 5, { transition, transitionDuration: 200, plugins: [probe] })
  carousel = mounted.carousel
  const { events, errors } = observeTransitionLifecycle(carousel)
  try {
    carousel.goTo(2)
    frame(200)
    await Promise.resolve()
    frame(300)
    assert.equal(cleaned, 1)
    assert.equal(carousel.getIndex(), 4)
    assert.equal(probe.ctx.getStep(), 120)
    assert.equal(probe.ctx.getPosition(), 480)
    assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(events, ['start:2', 'start:4', 'end:4', 'change:2:4'])
    assert.deepEqual(errors, [])
    assert.equal(clock.frames.size, pending)
  } finally {
    carousel.destroy()
  }
})

test('custom transition factories can queue navigation without replacing an unpublished owner', async () => {
  const pending = clock.frames.size
  let carousel
  const instances = []
  const transition = {
    name: 'factory-navigation',
    create() {
      const state = { renders: [], cleaned: 0 }
      instances.push(state)
      if (instances.length === 1) carousel.goTo(4)
      return {
        render(progress) { state.renders.push(progress) },
        destroy() { state.cleaned++ },
      }
    },
  }
  const mounted = mount(100, 5, { transition, transitionDuration: 200 })
  carousel = mounted.carousel
  const { events, errors } = observeTransitionLifecycle(carousel)
  try {
    carousel.goTo(2)
    await Promise.resolve()
    assert.equal(instances.length, 2)
    assert.deepEqual(instances[0], { renders: [0], cleaned: 1 })
    frame(200)
    frame(300)
    assert.equal(carousel.getIndex(), 4)
    assert.deepEqual(instances[1], { renders: [0, 0.5, 1], cleaned: 1 })
    assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(events, ['start:2', 'start:4', 'end:4', 'change:0:4'])
    assert.deepEqual(errors, [])
    assert.equal(clock.frames.size, pending)
  } finally {
    carousel.destroy()
  }
})

// These fixtures supply only the geometry needed to enter the focus controller.
// Actual Tab ordering, clipping and native focus-scroll live in the browser spec.
function focusSlideControl(mounted, index, { left = 1000, width = 40, scope = document } = {}) {
  const { viewport, track } = mounted
  const slide = track.children[index]
  const control = new Element('input')
  control.value = 'retained input'
  control.ownerDocument = document
  control.getRootNode = () => scope
  control.getBoundingClientRect = () => ({ left, right: left + width, width })
  viewport.getBoundingClientRect = () => ({ left: 0, right: viewport.offsetWidth, width: viewport.offsetWidth })
  slide.appendChild(control)
  scope.activeElement = control
  viewport.dispatchEvent({
    type: 'focusin', target: control,
    composedPath: () => [control, slide, track, viewport],
  })
  // The browser can perform its focus-scroll after firing focusin.
  viewport.scrollLeft = 216
  return control
}

test('offscreen focus navigates immediately through normal events without changing configured animation', async () => {
  const probe = { name: 'focus-probe', install(ctx) { this.ctx = ctx } }
  let created = 0
  let cleaned = 0
  const transition = { name: 'focus-animation', create() {
    created++
    return { render() {}, destroy() { cleaned++ } }
  } }
  const mounted = mount(100, 4, { transition, transitionDuration: 1000, plugins: [probe] })
  const { carousel, viewport, track } = mounted
  const { events } = observeTransitionLifecycle(carousel)
  try {
    const control = focusSlideControl(mounted, 2)
    let clicks = 0
    control.addEventListener('click', () => clicks++)
    assert.equal(carousel.getIndex(), 0)
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 2)
    assert.equal(probe.ctx.getPosition(), 200)
    assert.equal(viewport.scrollLeft, 0)
    assert.equal(track.children[2].children[0], control)
    assert.equal(control.value, 'retained input')
    assert.equal(document.activeElement, control)
    control.dispatchEvent({ type: 'click' })
    assert.equal(clicks, 1)
    assert.deepEqual(events, ['start:2', 'end:2', 'change:0:2'])
    assert.equal(probe.ctx.options.transitionDuration, 1000)
    assert.equal(created, 0, 'focus must not hide the target behind a decorative effect')
    carousel.next()
    assert.equal(created, 1, 'subsequent ordinary navigation keeps its configured effect')
  } finally {
    carousel.destroy()
    document.activeElement = document.body
  }
  assert.equal(cleaned, 1)
})

test('focus on visible fractional or oversized controls keeps the current page', async () => {
  const mounted = mount(300, 6, { loop: true, slidesPerView: 2.5, startIndex: 4 })
  try {
    focusSlideControl(mounted, 0, { left: 250 })
    await Promise.resolve()
    assert.equal(mounted.carousel.getIndex(), 4)
    assert.equal(mounted.viewport.scrollLeft, 0)
    focusSlideControl(mounted, 0, { left: -25, width: 400 })
    await Promise.resolve()
    assert.equal(mounted.carousel.getIndex(), 4)
    assert.equal(mounted.viewport.scrollLeft, 0)
  } finally {
    mounted.carousel.destroy()
    document.activeElement = document.body
  }
})

test('queued focus follows the same original slide through a collection rebuild', async () => {
  const mounted = mount(100, 4, { transitionDuration: 700 })
  try {
    const control = focusSlideControl(mounted, 1)
    const originalSlide = control.parentNode
    mounted.carousel.addSlide({ content: 'Inserted before the current slide' }, 0)
    await Promise.resolve()
    assert.equal(mounted.carousel.getIndex(), 2)
    assert.equal(mounted.track.children[2], originalSlide)
    assert.equal(originalSlide.children[0], control)
    assert.equal(mounted.viewport.scrollLeft, 0)
  } finally {
    mounted.carousel.destroy()
    document.activeElement = document.body
  }
})

for (const action of ['destroy', 'remove', 'focus elsewhere']) {
  test(`queued focus is discarded after ${action}`, async () => {
    const mounted = mount(100, 4)
    const events = []
    mounted.carousel.on('transition:start', () => events.push('navigation'))
    try {
      const control = focusSlideControl(mounted, 2)
      let reads = 0
      control.getBoundingClientRect = () => { reads++; return { left: 1000, right: 1040, width: 40 } }
      if (action === 'destroy') mounted.carousel.destroy()
      else if (action === 'remove') mounted.carousel.removeSlide(2)
      else document.activeElement = document.body
      await Promise.resolve()
      assert.equal(reads, 0)
      assert.deepEqual(events, [])
    } finally {
      mounted.carousel.destroy()
      document.activeElement = document.body
    }
  })
}

test('focus cancels a loop custom transition and retires its completion before opening the input', async () => {
  const pending = clock.frames.size
  let cleaned = 0
  const transition = { name: 'focus-cancellation', create() {
    return { render() {}, destroy() { cleaned++ } }
  } }
  const mounted = mount(100, 4, { loop: true, transition, transitionDuration: 1000 })
  const { events } = observeTransitionLifecycle(mounted.carousel)
  try {
    mounted.carousel.goTo(1)
    frame(100)
    focusSlideControl(mounted, 3)
    await Promise.resolve()
    frame(2000)
    assert.equal(mounted.carousel.getIndex(), 3)
    assert.equal(cleaned, 1)
    assert.equal(mounted.viewport.querySelector('.carousel__transition'), null)
    assert.deepEqual(events, ['start:1', 'start:3', 'end:3', 'change:0:3'])
    assert.equal(clock.frames.size, pending)
  } finally {
    mounted.carousel.destroy()
    document.activeElement = document.body
  }
})

test('focus consumes a deferred resize before settling the focused logical slide', async () => {
  const probe = { name: 'focus-resize-probe', install(ctx) { this.ctx = ctx } }
  const mounted = mount(100, 5, { transitionDuration: 1000, plugins: [probe] })
  try {
    mounted.carousel.goTo(3)
    frame(30)
    mounted.host.width = 200
    ResizeObserver.flush()
    frame(16)
    focusSlideControl(mounted, 4)
    await Promise.resolve()
    assert.equal(probe.ctx.getStep(), 200)
    assert.equal(probe.ctx.getPosition(), 800)
    assert.equal(mounted.carousel.getIndex(), 4)
    assert.equal(mounted.viewport.scrollLeft, 0)
  } finally {
    mounted.carousel.destroy()
    document.activeElement = document.body
  }
})

test('focus cancellation cleanup can replace the layout without an obsolete focus navigation', async () => {
  let carousel
  const transition = { name: 'focus-cleanup-reentry', create() {
    return { render() {}, destroy() { carousel.update({ gap: 20, transition: 'slide', transitionDuration: 0 }); carousel.goTo(0) } }
  } }
  const mounted = mount(100, 4, { transition, transitionDuration: 1000 })
  carousel = mounted.carousel
  const { events } = observeTransitionLifecycle(carousel)
  try {
    carousel.goTo(1)
    focusSlideControl(mounted, 3)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 0)
    assert.deepEqual(events, ['start:1'])
  } finally {
    carousel.destroy()
    document.activeElement = document.body
  }
})

for (const action of ['goTo current', 'goTo another', 'next', 'update']) {
  test(`a newer ${action} supersedes queued focus while still resetting native scroll`, async () => {
    const mounted = mount(100, 4, { transitionDuration: 0 })
    try {
      focusSlideControl(mounted, 2)
      if (action === 'goTo current') mounted.carousel.goTo(0)
      else if (action === 'goTo another') mounted.carousel.goTo(3)
      else if (action === 'next') mounted.carousel.next()
      else mounted.carousel.update({ gap: 12 })
      await Promise.resolve()
      const expected = action === 'goTo another' ? 3 : action === 'next' ? 1 : 0
      assert.equal(mounted.carousel.getIndex(), expected)
      assert.equal(mounted.viewport.scrollLeft, 0)
    } finally {
      mounted.carousel.destroy()
      document.activeElement = document.body
    }
  })
}

test('expanding layout keeps one logical slide active and preserves standard mode on update', () => {
  const { carousel, host, track } = mount(900, 6, {
    layout: 'expand', expandVisible: 2.5, expandRatio: 2.5, expandPeek: 32,
    loop: true, gap: 18, transitionDuration: 0,
  })
  assert.equal(host.firstChild.classList.contains('carousel--expand'), true)
  assert.equal(carousel.getIndex(), 0)
  assert.ok(parseFloat(track.children[0].style.width) > parseFloat(track.children[1].style.width))
  assert.ok(Math.abs(Number(track.children[0].style['--carousel-expand-focus']) - 1) < 1e-9)
  carousel.next()
  assert.equal(carousel.getIndex(), 1)
  assert.ok(Math.abs(Number(track.children[1].style['--carousel-expand-focus']) - 1) < 1e-9)
  carousel.update({ layout: 'standard' })
  assert.equal(host.firstChild.classList.contains('carousel--expand'), false)
  assert.equal(parseFloat(track.children[0].style.width), 900)
  carousel.destroy()
})

test('expanding layout rejects incompatible options before creating DOM', () => {
  for (const options of [
    { layout: 'expand', slidesPerView: 2 },
    { layout: 'expand', transition: 'fade' },
    { layout: 'expand', expandVisible: .5 },
    { layout: 'expand', expandRatio: .5 },
    { layout: 'expand', expandPeek: -1 },
    { layout: 'nonexistent' },
  ]) {
    const host = new Element()
    assert.throws(() => new Carousel(host, [{ content: 'one' }], options))
    assert.equal(host.children.length, 0)
  }
})

test('slide updates render only changed content and retain neighboring DOM', () => {
  const host = new Element()
  const calls = [0, 0, 0]
  const slides = calls.map((_, i) => ({ id: `card-${i}`, content: () => {
    calls[i]++
    const content = new Element('input'); content.value = `value-${i}`; return content
  } }))
  const carousel = new Carousel(host, slides, { transitionDuration: 0 })
  try {
    const nodes = carousel.getSlideElements()
    nodes[0].firstChild.value = 'user edit'
    carousel.updateSlide(1, { content: '<p>replacement</p>' })
    assert.equal(carousel.getSlideElement(0), nodes[0])
    assert.equal(nodes[0].firstChild.value, 'user edit')
    assert.equal(carousel.getSlideElement(1), nodes[1])
    assert.equal(carousel.getSlideElement(1).innerHTML, '<p>replacement</p>')
    assert.equal(carousel.getSlideElement(2), nodes[2])
    assert.deepEqual(calls, [1, 1, 1])
    carousel.updateSlide(0, { meta: { price: 15 } })
    assert.equal(carousel.getSlideElement(0).firstChild.value, 'user edit')
    assert.deepEqual(calls, [1, 1, 1])
    assert.deepEqual(carousel.getSlide(0).meta, { price: 15 })
  } finally { carousel.destroy() }
})

test('moveSlide keeps the selected identity and original content without ids', () => {
  const { carousel, track } = mount(100, 4, { startIndex: 1, transitionDuration: 0 })
  try {
    const original = [...track.children]
    const data = carousel.getSlide()
    carousel.moveSlide(1, 3)
    assert.equal(carousel.getIndex(), 3)
    assert.equal(carousel.getSlide(), data)
    assert.deepEqual(track.children, [original[0], original[2], original[3], original[1]])
    carousel.moveSlide(0, 2)
    assert.equal(carousel.getIndex(), 3)
    carousel.moveSlide(3, 0)
    assert.equal(carousel.getIndex(), 0)
    assert.equal(track.children[0], original[1])
  } finally { carousel.destroy() }
})

test('setSlides reconciles immutable keyed data and publishes one collection event', () => {
  const host = new Element()
  const contents = ['a', 'b', 'c'].map(() => new Element('input'))
  const slides = contents.map((node, i) => ({ id: ['a','b','c'][i], content: () => node }))
  const carousel = new Carousel(host, slides, { startIndex: 1, transitionDuration: 0 })
  try {
    const before = carousel.getSlideElements()
    contents[1].value = 'preserved'
    const events = []
    carousel.on('slides:change', event => events.push(event))
    carousel.setSlides([{ ...slides[2] }, { ...slides[0] }, { ...slides[1], meta: { title: 'updated' } }])
    assert.equal(carousel.getIndex(), 2)
    assert.equal(carousel.getSlide().id, 'b')
    assert.deepEqual(carousel.getSlideElements(), [before[2], before[0], before[1]])
    assert.equal(contents[1].value, 'preserved')
    assert.equal(events.length, 1)
    assert.equal(events[0].type, 'set')
    assert.equal(events[0].count, 3)
    assert.equal(events[0].index, 2)
    carousel.setSlides([])
    assert.equal(carousel.getSlideCount(), 0)
    assert.equal(carousel.getIndex(), 0)
    assert.equal(carousel.getSlide(), null)
    carousel.setSlides(slides)
    assert.equal(carousel.getSlideCount(), 3)
    assert.equal(carousel.getIndex(), 0)
  } finally { carousel.destroy() }
})

test('collection validation is atomic and rejects ambiguous ids or invalid indices', () => {
  const { carousel, track } = mount(100, 3, { startIndex: 1, transitionDuration: 0 })
  try {
    const slides = carousel.getSlides()
    const nodes = [...track.children]
    for (const action of [
      () => carousel.setSlides([{ id: 'same', content: 'a' }, { id: 'same', content: 'b' }]),
      () => carousel.setSlides([{ content: 'ok' }, { content: null }]),
      () => carousel.updateSlide(1, { content: null }),
      () => carousel.updateSlide(-1, { content: 'x' }),
      () => carousel.moveSlide(0, 3),
      () => carousel.moveSlide(.5, 1),
    ]) assert.throws(action)
    assert.deepEqual(carousel.getSlides(), slides)
    assert.deepEqual(track.children, nodes)
    assert.equal(carousel.getIndex(), 1)
  } finally { carousel.destroy() }
})

test('option updates preserve live content and explicit refresh re-renders only its target', () => {
  const host = new Element()
  const calls = [0, 0]
  const carousel = new Carousel(host, calls.map((_, i) => ({ content: () => {
    calls[i]++; return new Element('input')
  } })))
  try {
    const content = carousel.getSlideElement(0).firstChild
    content.value = 'kept'
    carousel.update({ gap: 16 })
    assert.equal(carousel.getSlideElement(0).firstChild, content)
    assert.equal(content.value, 'kept')
    assert.deepEqual(calls, [1, 1])
    carousel.refresh(1)
    assert.deepEqual(calls, [1, 2])
    assert.equal(carousel.getSlideElement(0).firstChild, content)
    carousel.refresh()
    assert.deepEqual(calls, [2, 3])
  } finally { carousel.destroy() }
})

test('render state exposes continuous geometry for drag, loop copies and expand', () => {
  for (const layout of ['standard', 'expand']) {
    const probe = { name: 'frame-probe', install(ctx) { this.ctx = ctx } }
    const { carousel } = mount(400, 2, { layout, loop: true, gap: 12, plugins: [probe] })
    try {
      assert.equal(typeof carousel.getRenderState, 'function')
      const frames = []
      carousel.on('render', value => frames.push(value))
      probe.ctx.setPositionDrag(probe.ctx.getStep() * .25)
      assert.equal(frames.length, 1)
      const frame = frames[0]
      assert.equal(frame.phase, 'drag')
      assert.equal(frame.direction, 1)
      assert.equal(frame.viewportSize, 400)
      const first = frame.slides.find(slide => slide.index === 0 && !slide.isCopy)
      const next = frame.slides.find(slide => slide.index === 1 && !slide.isCopy)
      assert.ok(Math.abs(first.progress + .25) < 1e-9)
      assert.ok(Math.abs(first.focus - .75) < 1e-9)
      assert.ok(Math.abs(next.focus - .25) < 1e-9)
      assert.ok(frame.slides.every(slide => slide.visible >= 0 && slide.visible <= 1))
      assert.ok(Object.isFrozen(frame) && Object.isFrozen(frame.slides) && Object.isFrozen(first))
      assert.equal(carousel.getRenderState(), frame)
    } finally { carousel.destroy() }
  }
})

test('settled render snapshots clamp the selected index before notifying effects', () => {
  const { carousel } = mount(400, 5, { transitionDuration: 0 })
  try {
    carousel.goTo(4)
    const frames = []
    carousel.on('render', state => frames.push(state))

    carousel.update({ slidesPerView: 3 })
    assert.equal(carousel.getIndex(), 2)
    assert.equal(frames.at(-1).phase, 'idle')
    assert.equal(frames.at(-1).selectedIndex, 2)
    assert.equal(carousel.getRenderState().selectedIndex, 2)

    carousel.setSlides(carousel.getSlides().slice(0, 3))
    assert.equal(carousel.getIndex(), 0)
    assert.equal(frames.at(-1).selectedIndex, 0)
    assert.equal(carousel.getRenderState().selectedIndex, 0)
  } finally { carousel.destroy() }
})

test('custom layout controls geometry while navigation and DOM ownership remain in core', () => {
  const { carousel, track } = mount(400, 4, {
    transitionDuration: 0,
    layout: { name: 'application-stack', render: context => context.slides.map(slide => ({
      offset: slide.offset / 2, size: slide.size * .75, progress: slide.progress,
    })) },
  })
  try {
    assert.equal(parseFloat(track.children[0].style.width), 300)
    carousel.goTo(2)
    assert.equal(carousel.getIndex(), 2)
    const state = carousel.getRenderState().slides
    assert.equal(state[2].offset, 0)
    assert.equal(state[3].offset, 200)
    assert.equal(state[2].element, track.children[2])
    carousel.update({ layout: 'standard' })
    assert.equal(parseFloat(track.children[0].style.width), 400)
  } finally { carousel.destroy() }
})

test('a failing layout falls back once and never leaves half-written geometry', () => {
  let fail = false
  const { carousel } = mount(400, 3, { transitionDuration: 0, layout: {
    name: 'fallible-layout', render: context => fail ? [{ offset: NaN, size: 2 }] : context.slides,
  } })
  try {
    const errors = []
    carousel.on('layout:error', error => errors.push(error))
    fail = true
    carousel.next()
    carousel.next()
    assert.equal(carousel.getIndex(), 2)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].name, 'fallible-layout')
    assert.ok(carousel.getRenderState().slides.every(slide => Number.isFinite(slide.offset)))
  } finally { carousel.destroy() }
})

test('slide effects share the core clock, restore owned styles, and can be removed', async () => {
  const { createSlideEffect } = await import('../src/index.js')
  assert.equal(typeof createSlideEffect, 'function')
  const renders = []
  let disposed = 0
  const effect = createSlideEffect({ name: 'test-effect', create({ setStyle }) {
    return { render(state) {
      renders.push(state)
      for (const slide of state.slides) setStyle(slide.element, '--test-focus', String(slide.focus))
    }, destroy() { disposed++ } }
  } })
  const { carousel, track } = mount(400, 3, { transitionDuration: 100, plugins: [effect] })
  try {
    assert.equal(track.children[0].style['--test-focus'], '1')
    carousel.next()
    frame(25)
    assert.ok(renders.some(state => state.phase === 'animation' && state.transitionProgress === .25))
    frame(75)
    assert.equal(carousel.getIndex(), 1)
    assert.equal(track.children[1].style['--test-focus'], '1')
    const count = renders.length
    assert.equal(carousel.unuse(effect.name), true)
    assert.equal(disposed, 1)
    assert.equal(track.children[1].style['--test-focus'] ?? '', '')
    carousel.next(); frame(100)
    assert.equal(renders.length, count)
    assert.equal(carousel.unuse(effect.name), false)
    carousel.use(effect)
    assert.equal(track.children[2].style['--test-focus'], '1')
  } finally { carousel.destroy() }
  assert.equal(disposed, 2)
})

test('parallax synchronizes programmatic position changes without a private animation loop', () => {
  const probe = { name: 'render-probe', install(ctx) { this.ctx = ctx } }
  const { carousel, track } = mount(400, 3, { plugins: [createParallax({ factor: .2 }), probe] })
  try {
    const before = clock.frames.size
    probe.ctx.setPositionDrag(100)
    assert.equal(track.children[0].firstChild.firstChild.style.transform, 'translateX(5%)')
    assert.equal(clock.frames.size, before)
  } finally { carousel.destroy() }
})

for (const transition of ['slide', 'fade', 'pixel']) {
  test(`${transition} publishes every core animation frame and no frames after cancellation`, () => {
    const { carousel } = mount(300, 3, { transition, transitionDuration: 100 })
    try {
      const frames = []
      carousel.on('render', state => frames.push(state))
      carousel.next()
      frame(25)
      assert.ok(frames.some(state => state.transitionProgress === .25), 'effects receive the shared timeline')
      carousel.update({ gap: 5 })
      const count = frames.length
      frame(200)
      assert.equal(frames.length, count)
      assert.equal(carousel.getRenderState().phase, 'idle')
    } finally { carousel.destroy() }
  })
}

test('effect style owners release out of order without resurrecting removed styles', async () => {
  const { createSlideEffect } = await import('../src/index.js')
  const { carousel, track } = mount(300, 2)
  const node = track.children[0]
  node.style.setProperty('--shared', 'application')
  const make = (name, value) => createSlideEffect({ name, create({ setStyle }) {
    return { render() { setStyle(node, '--shared', value) } }
  } })
  try {
    const first = make('first', 'first'); const second = make('second', 'second')
    carousel.use(first).use(second)
    assert.equal(node.style.getPropertyValue('--shared'), 'second')
    carousel.unuse(first.name)
    assert.equal(node.style.getPropertyValue('--shared'), 'second')
    carousel.unuse(second.name)
    assert.equal(node.style.getPropertyValue('--shared'), 'application')
    carousel.use(first)
    node.style.setProperty('--shared', 'new application value')
    carousel.unuse(first.name)
    assert.equal(node.style.getPropertyValue('--shared'), 'new application value')
  } finally { carousel.destroy() }
})

test('failed effects are isolated, restore styles and destroy resources exactly once', async () => {
  const { createSlideEffect } = await import('../src/index.js')
  const { carousel, track } = mount(300, 3, { transitionDuration: 0 })
  const errors = []; let destroyed = 0
  carousel.on('effect:error', error => errors.push(error))
  const effect = createSlideEffect({ name: 'bad-effect', create({ setStyle }) {
    return { render(state) {
      setStyle(state.slides[0].element, '--managed', 'changed')
      if (state.index > 0) throw new Error('effect failed')
    }, destroy() { destroyed++ } }
  } })
  try {
    carousel.use(effect)
    carousel.next()
    carousel.next()
    assert.equal(carousel.getIndex(), 2)
    assert.equal(errors.length, 1)
    assert.equal(errors[0].error.message, 'effect failed')
    assert.equal(track.children[0].style.getPropertyValue('--managed'), '')
    assert.equal(destroyed, 1)
    carousel.unuse(effect.name)
    assert.equal(destroyed, 1)
  } finally { carousel.destroy() }
})

for (const transition of ['slide', 'fade', 'pixel']) {
  test(`${transition} render listeners can cancel without stale completion`, () => {
    const { carousel } = mount(300, 3, { transition, transitionDuration: 0 })
    try {
      const completed = []
      carousel.on('transition:end', value => completed.push(value))
      carousel.once('render', () => carousel.update({ gap: 14 }))
      carousel.next()
      assert.deepEqual(completed, [])
      assert.equal(carousel.getRenderState().phase, 'idle')
      assert.equal(carousel.getRenderState().transitionProgress, null)
    } finally { carousel.destroy() }
  })
}

test('retired plugin commands cannot mutate a live carousel after unuse', () => {
  let retired
  const { carousel } = mount(300, 3, { transitionDuration: 0,
    plugins: [{ name: 'retired-commands', install(ctx) { retired = ctx } }] })
  try {
    carousel.unuse('retired-commands')
    retired.next()
    retired.setPositionDrag(300)
    retired.setSlides([])
    retired.emit('resize', {})
    assert.equal(carousel.getIndex(), 0)
    assert.equal(carousel.getSlideCount(), 3)
    assert.equal(carousel.getRenderState().position, 0)
  } finally { carousel.destroy() }
})

test('plugin destructors can remove peers without a duplicate disposal', () => {
  const { carousel } = mount(300, 3)
  const calls = []
  carousel.use({ name: 'first-disposal', install() {}, destroy() { calls.push('first') } })
  carousel.use({ name: 'second-disposal', install() {}, destroy() {
    calls.push('second'); carousel.unuse('first-disposal')
  } })
  carousel.destroy()
  assert.deepEqual(calls, ['second', 'first'])
})

test('custom layout reentry never writes obsolete geometry or publishes retired resize', () => {
  const { carousel } = mount(300, 3)
  const sizes = []
  carousel.on('resize', () => sizes.push(carousel.getRenderState().slides[0].size))
  try {
    carousel.update({ layout: { name: 'reentrant-layout', render(frame) {
      carousel.update({ layout: 'standard', gap: 9 })
      return frame.slides.map(slide => ({ offset: slide.offset, size: 7 }))
    } } })
    assert.equal(carousel.getRenderState().slides[0].size, 300)
    assert.deepEqual(sizes, [300])
  } finally { carousel.destroy() }
})

test('releasing one effect property restores its baseline without stopping other properties', async () => {
  const { createSlideEffect } = await import('../src/index.js')
  const { carousel, track } = mount(300, 2)
  const node = track.children[0]
  node.style.setProperty('--one', 'original')
  let release
  const effect = createSlideEffect({ name: 'release', create({ setStyle }) {
    release = () => setStyle(node, '--one', null)
    return { render() { setStyle(node, '--one', 'changed'); setStyle(node, '--two', 'retained') } }
  } })
  try {
    carousel.use(effect)
    release()
    assert.equal(node.style.getPropertyValue('--one'), 'original')
    assert.equal(node.style.getPropertyValue('--two'), 'retained')
  } finally { carousel.destroy() }
})

test('settlement and stopAnimation expose idle snapshots rather than stale animated state', () => {
  const probe = { name: 'stop-state', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(300, 3, { transitionDuration: 100, plugins: [probe] })
  try {
    let ended
    carousel.on('transition:end', () => { ended = carousel.getRenderState() })
    carousel.next(); frame(100)
    assert.equal(ended.phase, 'idle')
    assert.equal(ended.transitionProgress, null)
    carousel.next(); frame(25)
    const before = carousel.getRenderState().position
    probe.ctx.stopAnimation()
    assert.equal(carousel.getRenderState().phase, 'idle')
    assert.equal(carousel.getRenderState().transitionProgress, null)
    assert.equal(carousel.getRenderState().position, before)
  } finally { carousel.destroy() }
})

test('a newer snap-back owns the animation until its own completion', () => {
  const probe = { name: 'snap-clock', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(100, 5, { transitionDuration: 100, plugins: [probe] })
  try {
    probe.ctx.setPositionDrag(160)
    probe.ctx.snapBack(0)
    frame(25)
    probe.ctx.snapBack(2)
    frame(75)
    const state = carousel.getRenderState()
    assert.equal(state.phase, 'animation', 'the older completion must not settle the newer motion')
    assert.equal(state.selectedIndex, 2)
    frame(25)
    assert.equal(carousel.getRenderState().position, 200)
    assert.equal(carousel.getRenderState().phase, 'idle')
  } finally { carousel.destroy() }
})

for (const loop of [false, true]) {
  test(`snap-back preserves its logical destination in a zero-width ${loop ? 'loop' : 'finite'} viewport`, () => {
    const probe = { name: 'snap-hidden', install(ctx) { this.ctx = ctx } }
    const { carousel, host } = mount(0, 5, { loop, plugins: [probe] })
    try {
      probe.ctx.snapBack(2)
      assert.equal(carousel.getIndex(), 2)
      host.width = 100
      ResizeObserver.flush()
      frame(16)
      assert.equal(carousel.getIndex(), 2)
      assert.equal(carousel.getRenderState().position, 200)
    } finally { carousel.destroy() }
  })
}

for (const transition of ['fade', 'stairs']) {
  test(`snap-back cancels the resources and completion of an active ${transition} transition`, () => {
    const probe = { name: 'snap-transition', install(ctx) { this.ctx = ctx } }
    const { carousel, viewport, track } = mount(100, 5, {
      transition, transitionDuration: 100, plugins: [probe],
    })
    const changes = []
    carousel.on('slide:change', event => changes.push(event))
    try {
      carousel.goTo(3)
      frame(25)
      probe.ctx.snapBack(1)
      assert.equal(viewport.children.length, 1, 'the cancelled overlay must be removed')
      frame(100)
      assert.equal(carousel.getRenderState().position, 100)
      assert.equal(carousel.getRenderState().phase, 'idle')
      assert.deepEqual(changes, [], 'cancelled navigation must not complete during snap-back')
      if (transition === 'fade') {
        assert.ok(track.children.every(slide => slide.style.position === ''),
          'fade must restore the finite layout before snap-back')
      }
    } finally { carousel.destroy() }
  })
}

test('physical geometry drives finite targets, render slots and clipped last-page identity', () => {
  let measurements = 0
  const geometry = { name: 'variable', measure(context) {
    measurements++
    assert.ok(Object.isFrozen(context) && Object.isFrozen(context.slides))
    assert.equal(context.viewportSize, 300)
    return { slides: [{ offset: 0, size: 100 }, { offset: 120, size: 300 },
      { offset: 440, size: 160 }, { offset: 620, size: 180 }] }
  } }
  const { carousel, track } = mount(300, 4, { geometry, gap: 20, transitionDuration: 0 })
  try {
    const model = carousel.getNavigationGeometry()
    assert.ok(Object.isFrozen(model))
    assert.deepEqual(model.snapPoints, [0, 120, 440, 620])
    assert.equal(model.maxPosition, 500)
    assert.equal(model.lastIndex, 3)
    assert.deepEqual(track.children.map(slide => slide.style.width), ['100px', '300px', '160px', '180px'])
    carousel.next()
    assert.equal(carousel.getRenderState().position, 120)
    carousel.goTo(99)
    assert.equal(carousel.getIndex(), 3)
    assert.equal(carousel.getRenderState().position, 500)
    assert.deepEqual(carousel.getRenderState().slides.map(slide => slide.offset), [-500, -380, -60, 120])
    carousel.next()
    assert.equal(carousel.getIndex(), 3)
    carousel.prev()
    assert.equal(carousel.getRenderState().position, 440)
    assert.equal(measurements, 1, 'navigation must not remeasure application geometry')
  } finally { carousel.destroy() }
  assert.equal(carousel.getNavigationGeometry(), null)
})

test('independent snap points interpolate layout progress and declared visual coverage', () => {
  let context
  const geometry = { name: 'separate-snaps', measure() {
    return { slides: [{ offset: 0, size: 60 }, { offset: 100, size: 80 }],
      snapPoints: [0, 140], loopLength: 220 }
  } }
  const probe = { name: 'geometry-probe', install(ctx) { this.ctx = ctx } }
  const { carousel, track } = mount(300, 2, { geometry, loop: true, slidesPerView: 1,
    layout: { name: 'coverage', visibleSlides: 5, render(input) { context = input; return input.slides } },
    plugins: [probe], transitionDuration: 0,
  })
  try {
    assert.equal(track.children.length, 8)
    probe.ctx.setPositionDrag(70)
    assert.equal(context.logicalPosition, .5)
    assert.equal(carousel.getIndex(), 1, 'nearest snap ties advance')
    assert.ok(carousel.getRenderState().slides.every(slide => Number.isFinite(slide.progress)))
    carousel.goTo(1)
    assert.equal(carousel.getRenderState().position, 140)
    carousel.prev()
    assert.equal(carousel.getRenderState().position, 0)
  } finally { carousel.destroy() }
})

test('geometry errors fall back once until reconfiguration and allow a later repair', () => {
  const { carousel, host } = mount(300, 3, { transitionDuration: 0 })
  let failures = 0
  const errors = []
  carousel.on('geometry:error', event => errors.push(event))
  try {
    carousel.update({ geometry: { name: 'broken', measure() { failures++; throw 'Bad measurement' } } })
    assert.equal(errors.length, 1)
    assert.equal(errors[0].name, 'broken')
    assert.equal(errors[0].error.message, 'Bad measurement')
    assert.equal(carousel.getNavigationGeometry().uniform, true)
    carousel.next()
    host.width = 400
    ResizeObserver.flush(); frame(16)
    assert.equal(failures, 1, 'responsive refresh must not call a retired failing measurement')
    assert.equal(carousel.getIndex(), 1)
    carousel.update({ geometry: { name: 'repaired', measure({ count }) {
      return { slides: Array.from({ length: count }, (_, i) => ({ offset: i * 100, size: 90 })), maxPosition: 200 }
    } } })
    assert.equal(carousel.getNavigationGeometry().uniform, false)
    carousel.next()
    assert.equal(carousel.getRenderState().position, 200)
  } finally { carousel.destroy() }
})

test('geometry callbacks can replace a collection without publishing obsolete measurements', () => {
  const { carousel } = mount(300, 3, { transitionDuration: 0 })
  let reenter = true
  const geometry = { name: 'reentrant', measure({ count }) {
    if (reenter) {
      reenter = false
      carousel.setSlides([{ content: 'Current A' }, { content: 'Current B' }])
    }
    return { slides: Array.from({ length: count }, (_, i) => ({ offset: i * 100, size: 100 })),
      maxPosition: Math.max(0, count - 1) * 100 }
  } }
  try {
    carousel.update({ geometry })
    assert.equal(carousel.getNavigationGeometry().count, 2)
    assert.equal(carousel.getSlideCount(), 2)
    carousel.goTo(1)
    assert.equal(carousel.getRenderState().position, 100)
    assert.equal(carousel.getRenderState().slides.length, 2)
  } finally { carousel.destroy() }
})

test('uniform measurements leave metadata untouched and a failing metadata snapshot can fall back safely', () => {
  let reads = 0
  const meta = { get width() { reads++; throw new Error('Metadata unavailable') } }
  const { carousel } = mount(200, 2, { transitionDuration: 0 })
  const errors = []
  carousel.on('geometry:error', event => errors.push(event.error.message))
  try {
    carousel.setSlides([{ content: 'First', meta }, { content: 'Second' }])
    carousel.update({ gap: 10 })
    assert.equal(reads, 0)
    carousel.update({ geometry: { name: 'metadata-sizes', measure({ slides }) {
      return { slides: slides.map((slide, index) => ({ offset: index * 200, size: slide.meta?.width ?? 200 })) }
    } } })
    assert.equal(reads, 1)
    assert.deepEqual(errors, ['Metadata unavailable'])
    assert.equal(carousel.getNavigationGeometry().uniform, true)
    carousel.next()
    assert.equal(carousel.getIndex(), 1)
  } finally { carousel.destroy() }
})

test('error-handler content updates do not retry a failed geometry recursively during the same measurement', () => {
  const geometry = { name: 'persistent-error', measure({ viewportSize, count }) {
    if (viewportSize > 200) throw new Error('Still unavailable')
    return { slides: Array.from({ length: count }, (_, i) => ({ offset: i * 100, size: 100 })) }
  } }
  const { carousel, host } = mount(200, 3, { geometry, transitionDuration: 0 })
  let errors = 0
  carousel.on('geometry:error', () => {
    errors++
    if (errors === 1) carousel.updateSlide(0, { content: 'Geometry fallback' })
  })
  try {
    host.width = 400
    ResizeObserver.flush(); frame(16)
    assert.equal(errors, 1)
    assert.equal(carousel.getNavigationGeometry().uniform, true)
    assert.equal(carousel.getNavigationGeometry().viewportSize, 400)
    assert.equal(carousel.getRenderState().viewportSize, 400)
    assert.equal(carousel.getSlide(0).content, 'Geometry fallback')
    carousel.update({ geometry })
    assert.equal(errors, 2, 'an explicit later reconfiguration may retry the failed definition')
  } finally { carousel.destroy() }
})

for (const loop of [false, true]) {
  test(`physical resize settles the pending ${loop ? 'loop' : 'finite'} destination without recreating content`, () => {
    let measurements = 0
    const geometry = { name: 'responsive-physical', measure({ viewportSize, count }) {
      measurements++
      return { slides: Array.from({ length: count }, (_, i) => ({ offset: i * viewportSize / 2, size: viewportSize / 2 })),
        maxPosition: (count - 1) * viewportSize / 2 }
    } }
    const { carousel, host } = mount(200, 4, { loop, geometry, transitionDuration: 100 })
    const elements = carousel.getSlideElements()
    const events = []
    carousel.on('slide:change', ({ index }) => events.push(index))
    try {
      carousel.goTo(2)
      frame(20)
      host.width = 400
      ResizeObserver.flush(); frame(16)
      assert.equal(carousel.getIndex(), 2)
      assert.equal(carousel.getRenderState().position, 400)
      assert.equal(carousel.getRenderState().phase, 'idle')
      assert.deepEqual(carousel.getSlideElements(), elements)
      assert.deepEqual(events, [2])
      assert.equal(measurements, 2, 'one physical measurement per observed size')
      frame(200)
      assert.deepEqual(events, [2], 'the old clock cannot complete again')
    } finally { carousel.destroy() }
  })
}

test('metadata and thumbnail updates preserve the active clock, revision and live content', () => {
  const { carousel } = mount(200, 4, { transitionDuration: 100 })
  const elements = carousel.getSlideElements()
  let resets = 0, resizes = 0
  const changes = [], updates = []
  carousel.on('render:reset', () => resets++)
  carousel.on('resize', () => resizes++)
  carousel.on('slide:change', event => changes.push(event.index))
  carousel.on('slides:change', event => updates.push(event))
  try {
    carousel.goTo(2)
    frame(20)
    const before = carousel.getRenderState()
    carousel.updateSlide(1, { meta: { rating: 5 }, thumb: 'new-thumbnail.jpg' })
    const after = carousel.getRenderState()
    assert.equal(after.phase, 'animation')
    assert.equal(after.position, before.position)
    assert.equal(after.revision, before.revision)
    assert.equal(resets, 0)
    assert.equal(resizes, 0)
    assert.deepEqual(carousel.getSlideElements(), elements)
    assert.deepEqual(updates[0].updated, [1])
    assert.deepEqual(updates[0].fields, ['meta', 'thumb'])
    frame(100)
    assert.deepEqual(changes, [2])
  } finally { carousel.destroy() }
})

test('point content refresh retains measured geometry and cleans up only the replaced owner', () => {
  let measurements = 0
  const probe = { name: 'point-update', install(ctx) { this.ctx = ctx } }
  const { carousel } = mount(300, 3, { transitionDuration: 0, plugins: [probe],
    geometry: { name: 'fixed', measure({ count }) {
      measurements++
      return { slides: Array.from({ length: count }, (_, i) => ({ offset: i * 100, size: 100 })), maxPosition: 200 }
    } },
  })
  const calls = []
  const owner = id => () => ({ element: new Element('input'), destroy() { calls.push(id) } })
  try {
    carousel.setSlides([0, 1, 2].map(id => ({ id, content: owner(id) })))
    const elements = carousel.getSlideElements()
    const neighboring = [elements[0].firstChild, elements[2].firstChild]
    const model = carousel.getNavigationGeometry()
    const measured = measurements
    carousel.goTo(1)
    carousel.refresh(1)
    assert.deepEqual(calls, [1])
    assert.equal(carousel.getNavigationGeometry(), model)
    assert.equal(measurements, measured)
    assert.equal(elements[0].firstChild, neighboring[0])
    assert.equal(elements[2].firstChild, neighboring[1])
    assert.equal(carousel.getIndex(), 1)
  } finally { carousel.destroy() }
  assert.equal(calls[0], 1)
  assert.deepEqual(calls.slice(1).sort(), [0, 1, 2])
})

test('fade retains physical slide sizes and hides short-loop replicas until cleanup', () => {
  const { carousel, track } = mount(300, 2, { loop: true, transition: 'fade', transitionDuration: 100,
    geometry: { name: 'fade-sizes', measure() {
      return { slides: [{ offset: 0, size: 120 }, { offset: 130, size: 160 }], loopLength: 300 }
    } },
  })
  try {
    carousel.next()
    frame(20)
    assert.deepEqual(carousel.getRenderState().slides.map(slide => slide.size), [120, 160])
    assert.equal(carousel.getSlideElement(0).style.width, '120px')
    assert.equal(carousel.getSlideElement(1).style.width, '160px')
    const copies = track.children.filter(element => element.dataset.carouselCopy !== undefined)
    assert.ok(copies.length > 0)
    assert.ok(copies.every(element => element.style.visibility === 'hidden'))
    frame(100)
    assert.ok(copies.every(element => element.style.visibility === ''))
    assert.equal(carousel.getIndex(), 1)
  } finally { carousel.destroy() }
})

test('focus effect restores authored styles on removed content and when uninstalled', async () => {
  const { createFocusEffect } = await import('../src/index.js')
  assert.throws(() => createFocusEffect({ opacity: 1.1 }), RangeError)
  assert.throws(() => createFocusEffect({ selector: '  ' }), TypeError)
  const { carousel, track } = mount(300, 3, { transitionDuration: 0 })
  const effect = createFocusEffect({ scale: .8, opacity: .5, offset: 16 })
  try {
    const targets = track.children.map(slide => slide.appendChild(new Element('div')))
    const [first, second, third] = targets
    first.style.setProperty('opacity', '0.25')
    third.style.setProperty('translate', '5px 5px')
    carousel.use(effect)
    assert.equal(first.style.scale, '1')
    assert.equal(second.style.scale, '0.8')
    assert.equal(second.style.opacity, '0.5')
    assert.equal(second.style.translate, '0 16px')
    third.remove()
    carousel.next()
    assert.equal(first.style.opacity, '0.5')
    assert.equal(second.style.opacity, '1')
    assert.equal(third.style.translate, '5px 5px')
    second.style.setProperty('scale', '1.2')
    assert.ok(carousel.unuse(effect.name))
    assert.equal(first.style.opacity, '0.25')
    assert.equal(second.style.scale, '1.2')
    assert.equal(second.style.getPropertyValue('translate'), '')
  } finally { carousel.destroy() }
})

test('surface navigation uses inert snapshots and restores live content on finish and cancellation', async () => {
  const { createSurfaceCrossfade, createSurfacePageTurn } = await import('../src/index.js')
  const { carousel, viewport, track } = mount(300, 3, {
    transitionDuration: 100, transition: createSurfaceCrossfade({ commitAt: .5 }),
  })
  const errors = []
  carousel.on('transition:error', error => errors.push(error))
  viewport.ownerDocument = document
  try {
    const source = track.children[0]
    const button = source.appendChild(new Element('button'))
    track.style.setProperty('opacity', '0.75')
    carousel.next()
    assert.deepEqual(errors, [])
    const overlay = viewport.children.find(node => node !== track)
    const shield = viewport.children.find(node => node !== track && node !== overlay)
    assert.ok(shield, 'pointer owner is separate from inert decorative content')
    assert.equal(shield.getAttribute('aria-hidden'), 'true')
    assert.notEqual(shield.inert, true)
    assert.equal(overlay.inert, true)
    assert.equal(overlay.getAttribute('aria-hidden'), 'true')
    assert.equal(track.style.opacity, '0')
    const [from, to] = overlay.children
    assert.notEqual(from, source)
    assert.notEqual(from.firstChild, button)
    assert.equal(from.inert && to.inert, true)
    frame(50)
    assert.equal(from.style.opacity, '0.5')
    assert.equal(to.style.opacity, '0.5')
    frame(50)
    assert.equal(overlay.parentNode, null)
    assert.equal(shield.parentNode, null)
    assert.equal(button.parentNode, source)
    assert.equal(track.style.opacity, '0.75')
    assert.equal(track.style.getPropertyValue('pointer-events'), '')
    carousel.update({ transition: createSurfacePageTurn({ perspective: 700 }) })
    carousel.prev()
    const turn = viewport.children.find(node => node !== track)
    const turnShield = viewport.children.find(node => node !== track && node !== turn)
    assert.ok(turnShield)
    assert.equal(turn.style.perspective, '700px')
    frame(50)
    assert.equal(turn.firstChild.style.transform, 'rotateY(45deg)')
    track.style.setProperty('opacity', '0.4')
    carousel.destroy()
    assert.equal(turn.parentNode, null)
    assert.equal(turnShield.parentNode, null)
    assert.equal(track.style.opacity, '0.4')
    assert.deepEqual(errors, [])
  } finally { carousel.destroy() }
})

test('initial lazy rendering follows a collection replacement made by the selected factory', t => {
  let intersect
  const original = globalThis.IntersectionObserver
  t.after(() => { globalThis.IntersectionObserver = original })
  globalThis.IntersectionObserver = class {
    targets = new Set()
    constructor(callback) {
      intersect = element => {
        if (this.targets.has(element)) callback([{ target: element, isIntersecting: true }])
      }
    }
    observe(element) { this.targets.add(element) }
    unobserve(element) { this.targets.delete(element) }
    disconnect() { this.targets.clear() }
  }

  const { carousel } = mount(100, 1, { loop: false })
  t.after(() => carousel.destroy())
  carousel.setSlides([{ id: 'initial', lazy: true, content() {
    carousel.setSlides([
      { id: 'selected', lazy: true, content: 'New selection' },
      { id: 'neighbor', lazy: true, content: 'New neighbor' },
    ])
    return 'Obsolete'
  } }])

  carousel.use(createLazyLoad({ preload: 0 }))
  assert.equal(carousel.getSlideElement(0).innerHTML, 'New selection')
  const neighbor = carousel.getSlideElement(1)
  assert.equal(neighbor.innerHTML, '')
  intersect(neighbor)
  assert.equal(neighbor.innerHTML, 'New neighbor')
})

test('removing swipe mid-drag releases motion for requested continuous scrolling', async t => {
  const scroll = createAutoScroll({ pauseOnInteraction: false })
  const { carousel, viewport } = mount(100, 4, {
    loop: true, transitionDuration: 0, plugins: [scroll, createSwipe()],
  })
  t.after(() => carousel.destroy())
  assert.equal(scroll.getState().running, true)
  const pointer = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientY: 0 }
  viewport.dispatchEvent({ ...pointer, type: 'pointerdown', clientX: 100 })
  window.dispatchEvent({ ...pointer, type: 'pointermove', clientX: 40, preventDefault() {} })
  assert.equal(carousel.getRenderState().phase, 'drag')

  carousel.unuse('swipe')
  window.dispatchEvent({ ...pointer, type: 'pointerup', clientX: 40 })
  await Promise.resolve()
  assert.equal(scroll.getState().running, true)
  const position = carousel.getRenderState().position
  frame(16)
  frame(16)
  assert.ok(carousel.getRenderState().position > position)
})

test('stationary tap preserves fractional continuous scrolling in both plugin orders', async t => {
  for (const swipeFirst of [true, false]) {
    const scroll = createAutoScroll({ speed: 500, pauseOnInteraction: false })
    const swipe = createSwipe()
    const { carousel, viewport } = mount(400, 4, {
      loop: false, transitionDuration: 0, plugins: swipeFirst ? [swipe, scroll] : [scroll, swipe],
    })
    t.after(() => carousel.destroy())
    frame(100)
    frame(100)
    const held = carousel.getRenderState().position
    assert.ok(held > 0 && held < 200)
    const pointer = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 0 }
    viewport.dispatchEvent({ ...pointer, type: 'pointerdown' })
    window.dispatchEvent({ ...pointer, type: 'pointerup' })
    assert.equal(carousel.getRenderState().position, held)
    await Promise.resolve()
    assert.equal(scroll.getState().running, true)
    carousel.destroy()
  }
})

test('same-count slide replacement receives a complete autoplay interval', t => {
  const timers = new Map()
  let nextTimer = 0
  window.setTimeout = (callback, delay) => { timers.set(++nextTimer, { callback, delay }); return nextTimer }
  window.clearTimeout = id => timers.delete(id)
  t.after(() => { delete window.setTimeout; delete window.clearTimeout })
  const autoplay = createAutoplay({ interval: 1000, pauseOnHover: false, pauseOnFocus: false })
  const { carousel } = mount(400, 3, { loop: true, plugins: [autoplay] })
  t.after(() => carousel.destroy())
  frame(600)
  assert.equal(autoplay.getState().remaining, 400)
  carousel.update({ gap: 10 })
  assert.equal(autoplay.getState().remaining, 400)
  carousel.updateSlide(0, { meta: { title: 'Edited title' } })
  assert.equal(autoplay.getState().remaining, 400)
  carousel.setSlides(['d', 'e', 'f'].map(id => ({ id, content: id })))
  assert.equal(carousel.getSlide(0).id, 'd')
  assert.equal(autoplay.getState().remaining, 1000)
  assert.deepEqual([...timers.values()].map(timer => timer.delay), [1000])
})

test('responsive navigation rebuild restores focus to the matching destination', t => {
  const { carousel, host } = mount(400, 4, {
    loop: false, plugins: [createDots(), createThumbnails()],
  })
  t.after(() => carousel.destroy())
  const original = Element.prototype.remove
  t.mock.method(Element.prototype, 'remove', function () {
    if (this === document.activeElement) document.activeElement = document.body
    return original.call(this)
  })
  Element.prototype.focus = function () { document.activeElement = this }
  Element.prototype.getRootNode = () => document
  t.after(() => {
    delete Element.prototype.focus
    delete Element.prototype.getRootNode
    delete document.activeElement
  })
  let gap = 12
  for (const selector of ['.carousel__dots', '.carousel__thumbnails']) {
    const group = host.querySelector(selector)
    group.children[1].focus()
    carousel.update({ gap: gap++ })
    assert.equal(document.activeElement === group.children[1], true, selector)
  }
})

test('queued lazy observation does not announce a slide converted to eager', t => {
  let deliver
  const original = globalThis.IntersectionObserver
  t.after(() => { globalThis.IntersectionObserver = original })
  globalThis.IntersectionObserver = class {
    constructor(callback) { deliver = element => callback([{ target: element, isIntersecting: true }]) }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const { carousel } = mount(100, 2, { loop: false })
  t.after(() => carousel.destroy())
  carousel.updateSlide(1, { lazy: true, content: 'Pending' })
  carousel.use(createLazyLoad({ preload: 0 }))
  const target = carousel.getSlideElement(1)
  const events = []
  carousel.on('slide:lazyload', event => events.push(event.index))
  carousel.updateSlide(1, { lazy: false, content: 'Eager' })
  assert.equal(carousel.getSlideElement(1), target)
  assert.equal(target.innerHTML, 'Eager')
  deliver(target)
  assert.deepEqual(events, [])
  carousel.updateSlide(1, { lazy: true, content: 'Lazy again' })
  deliver(target)
  assert.deepEqual(events, [1])
  assert.equal(target.innerHTML, 'Lazy again')
})

test('focus inside oversized geometry moves the physical viewport without selecting another slide', async t => {
  for (const { sizes, loop } of [
    { sizes: [720, 1200], loop: false },
    { sizes: [720, 1200], loop: true },
    { sizes: [1200], loop: false },
    { sizes: [1200], loop: true },
  ]) {
    const mounted = mount(360, sizes.length, { loop, transitionDuration: 0,
      geometry: { name: 'oversized', measure() {
        let offset = 0
        return { slides: sizes.map(size => { const slide = { offset, size }; offset += size; return slide }) }
      } },
    })
    const { carousel, viewport, track } = mounted
    t.after(() => carousel.destroy())
    viewport.getBoundingClientRect = () => ({ left: 0, right: 360, width: 360 })
    const focus = async (index, inset) => {
      const slide = carousel.getSlideElement(index)
      const input = new Element('input')
      input.ownerDocument = document
      input.getRootNode = () => document
      input.getBoundingClientRect = () => {
        const offset = carousel.getRenderState().slides.find(slot => slot.element === slide && !slot.isCopy).offset
        const left = offset + inset
        return { left, right: left + 40, width: 40 }
      }
      slide.getBoundingClientRect = () => {
        const offset = carousel.getRenderState().slides.find(slot => slot.element === slide && !slot.isCopy).offset
        return { left: offset, right: offset + sizes[index], width: sizes[index] }
      }
      slide.appendChild(input)
      document.activeElement = input
      viewport.dispatchEvent({ type: 'focusin', target: input, composedPath: () => [input, slide, track, viewport] })
      viewport.scrollLeft = 200
      await Promise.resolve()
      const rect = input.getBoundingClientRect()
      assert.ok(rect.left >= -0.5 && rect.right <= 360.5, `${loop}: ${index}, ${inset}, ${JSON.stringify(rect)}`)
      assert.equal(carousel.getIndex(), index)
      assert.equal(carousel.getRenderState().selectedIndex, index)
      assert.equal(viewport.scrollLeft, 0)
    }
    for (let index = 0; index < sizes.length; index++) {
      await focus(index, 8)
      await focus(index, sizes[index] - 48)
    }
    for (let index = sizes.length - 1; index >= 0; index--) {
      await focus(index, sizes[index] - 48)
      await focus(index, 8)
    }
    // Logical navigation must continue to use normal snap destinations.
    await focus(sizes.length - 1, sizes.at(-1) - 48)
    carousel.goTo(0)
    assert.equal(carousel.getIndex(), 0)
    assert.equal(carousel.getRenderState().position % carousel.getNavigationGeometry().loopLength, 0)
    if (sizes.length > 1) {
      carousel.next()
      assert.equal(carousel.getIndex(), 1)
      carousel.prev()
      assert.equal(carousel.getIndex(), 0)
    }
    carousel.destroy()
  }
  t.after(() => { document.activeElement = document.body })
})


for (const kind of ['cover', 'surfaces']) {
  for (const scenario of [
    { order: 'observer-first', target: 2, elapsed: 50, current: 0, expected: 2, position: 400 },
    { order: 'media-first', target: 2, elapsed: 50, current: 0, expected: 2, position: 400 },
    { order: 'media-first', target: 4, elapsed: 50, current: 0, expected: 3, position: 440 },
    { order: 'media-first', target: 2, elapsed: 160, current: 2, expected: 2, position: 400 },
  ]) {
    const { order, target, elapsed, current, expected, position } = scenario
    test(`responsive breakpoint and viewport resize order settle the same decorative destination: ${kind}, ${order}, target ${target}, time ${elapsed}`, async () => {
      const matchMedia = window.matchMedia
      try {
        let matches = false
        const mediaListeners = new Set()
        window.matchMedia = query => query.includes('min-width') ? {
          get matches() { return matches },
          addEventListener(type, cb) { if (type === 'change') mediaListeners.add(cb) },
          removeEventListener(type, cb) { if (type === 'change') mediaListeners.delete(cb) },
        } : { matches: false, addEventListener() {}, removeEventListener() {} }

        const frames = []
        let destroyed = 0
        const create = () => ({ render(progress) { frames.push(progress) }, destroy() { destroyed++ } })
        const transition = kind === 'cover'
          ? { name: 'responsive-cover', create }
          : { kind: 'surfaces', name: 'responsive-surfaces', commitAt: .75, createSurfaces: create }
        const { carousel, host, viewport } = mount(280, 5, {
          transition, transitionDuration: 200, breakpoints: { 500: { slidesPerView: 2.8 } },
        })
        viewport.ownerDocument = document
        try {
          const events = []
          carousel.on('transition:end', ({ index }) => events.push(['end', index]))
          carousel.on('slide:change', ({ index, prevIndex }) => events.push(['change', prevIndex, index]))
          carousel.on('motion:idle', ({ index, reason }) => events.push(['idle', index, reason]))
          carousel.goTo(target)
          frame(elapsed)
          assert.equal(carousel.getIndex(), current, 'position at the transition phase before resize')
          assert.equal(viewport.querySelector('.carousel__transition') !== null, true)
          host.width = 560
          matches = true
          const media = () => { for (const listener of [...mediaListeners]) listener({ matches }) }
          const observer = () => { ResizeObserver.flush(); frame(16) }
          if (order === 'media-first') { media(); observer() }
          else { observer(); media() }
          assert.equal(carousel.getIndex(), expected, kind + ':' + order)
          assert.ok(Math.abs(carousel.getRenderState().position - position) < 1e-8)
          assert.equal(carousel.getRenderState().phase, 'idle')
          assert.equal(viewport.querySelector('.carousel__transition'), null)
          assert.equal(destroyed, 1)
          const rendered = frames.length
          frame(300)
          await Promise.resolve()
          assert.equal(frames.length, rendered, 'retired transition rendered again')
          assert.deepEqual(events, [['end', expected], ['change', 0, expected], ['idle', expected, 'complete']])
        } finally { carousel.destroy() }
      } finally { window.matchMedia = matchMedia }
    })
  }
}


test('decorative transition cleanup can supersede breakpoint settlement with an explicit update', async () => {
  const matchMedia = window.matchMedia
  let matches = false
  const listeners = new Set()
  window.matchMedia = query => query.includes('min-width') ? {
    get matches() { return matches },
    addEventListener(type, cb) { if (type === 'change') listeners.add(cb) },
    removeEventListener(type, cb) { if (type === 'change') listeners.delete(cb) },
  } : { matches: false, addEventListener() {}, removeEventListener() {} }

  let carousel, destroyed = 0
  try {
    const mounted = mount(280, 5, {
      transitionDuration: 200, breakpoints: { 500: { slidesPerView: 2.8 } },
      transition: { name: 'responsive-cleanup', create() {
        return { render() {}, destroy() { destroyed++; carousel.update({ gap: 12 }) } }
      } },
    })
    carousel = mounted.carousel
    const events = []
    carousel.on('transition:end', ({ index }) => events.push(['end', index]))
    carousel.on('slide:change', ({ index }) => events.push(['change', index]))
    carousel.on('motion:idle', ({ index, reason }) => events.push(['idle', index, reason]))
    carousel.goTo(2)
    frame(50)
    assert.equal(carousel.getIndex(), 0)
    mounted.host.width = 560
    matches = true
    for (const listener of [...listeners]) listener({ matches })
    ResizeObserver.flush()
    frame(16)
    frame(300)
    await Promise.resolve()
    assert.equal(carousel.getIndex(), 0, 'cleanup update owns cancellation at the rendered index')
    assert.equal(carousel.getRenderState().position, 0)
    assert.equal(mounted.host.children[0].style['--carousel-gap'], '12px')
    assert.equal(destroyed, 1)
    assert.deepEqual(events, [['idle', 0, 'cancel']])
  } finally { carousel?.destroy(); window.matchMedia = matchMedia }
})


for (const scenario of [
  { geometry: true, order: 'observer-first', snapBack: false, expected: 2 },
  { geometry: true, order: 'media-first', snapBack: false, expected: 2 },
  { geometry: true, order: 'media-first', snapBack: false, expected: 2, limit: true },
  { geometry: false, order: 'media-first', snapBack: false, expected: 0 },
  { geometry: true, order: 'media-first', snapBack: true, expected: 0 },
]) {
  const { geometry, order, snapBack, expected, limit = false } = scenario
  test(`responsive physical navigation settles only the promised destination: geometry ${geometry}, ${order}, snapback ${snapBack}, limit ${limit}`, async () => {
    const original = window.matchMedia
    let matches = false
    const listeners = new Set()
    window.matchMedia = query => query.includes('min-width') ? {
      get matches() { return matches },
      addEventListener(type, cb) { if (type === 'change') listeners.add(cb) },
      removeEventListener(type, cb) { if (type === 'change') listeners.delete(cb) },
    } : { matches: false, addEventListener() {}, removeEventListener() {} }

    const probe = { name: 'geometry-resize-probe', install(ctx) { this.ctx = ctx } }
    try {
      const { carousel, host } = mount(280, 5, {
        transition: 'slide', transitionDuration: 200, breakpoints: { 500: { slidesPerView: 2.8 } },
        plugins: [probe],
        ...(geometry ? { geometry: { name: 'unequal-widths', measure({ viewportSize, slidesPerView }) {
          let offset = 0
          const slides = [.8, .9, 1.1, .7, .9].map(ratio => {
            const size = ratio * viewportSize
            const slide = { offset, size }
            offset += size
            return slide
          })
          return { slides, ...(limit && slidesPerView > 1 ? { maxPosition: viewportSize } : {}) }
        } } } : {}),
      })
      try {
        const events = []
        carousel.on('transition:end', ({ index }) => events.push(['end', index]))
        carousel.on('slide:change', ({ index, prevIndex }) => events.push(['change', prevIndex, index]))
        carousel.on('motion:idle', ({ index, reason }) => events.push(['idle', index, reason]))
        if (snapBack) { probe.ctx.setPositionDrag(80); probe.ctx.snapBack(0) }
        else carousel.goTo(limit ? 4 : 2)
        frame(limit ? 5 : 10)
        assert.equal(carousel.getIndex(), 0)
        host.width = 560
        matches = true
        const media = () => { for (const listener of [...listeners]) listener({ matches }) }
        const observer = () => { ResizeObserver.flush(); frame(16) }
        if (order === 'media-first') { media(); observer() }
        else { observer(); media() }
        frame(300)
        await Promise.resolve()
        assert.equal(carousel.getIndex(), expected)
        assert.ok(Math.abs(carousel.getRenderState().position - (expected === 2 ? (limit ? 560 : 952) : 0)) < 1e-8)
        assert.deepEqual(events, expected === 2
          ? [['end', 2], ['change', 0, 2], ['idle', 2, 'complete']]
          : [['idle', 0, 'cancel']])
      } finally { carousel.destroy() }
    } finally { window.matchMedia = original }
  })
}

test('horizontal fade freezes the native fractional CSS height and restores authored sizing', () => {
  for (const [height, layoutBox, expected] of [
    ['100.25px', true, '100.25px'],
    ['93.375px', true, '93.375px'],
    ['0px', true, '0px'],
    ['auto', true, '100px'],
    ['50%', true, '100px'],
    ['Infinitypx', true, '100px'],
    ['-1px', true, '100px'],
    ['100.25px', false, '100px'],
  ]) {
    const { carousel, track } = mount(300, 3, { transition: 'fade', transitionDuration: 100 })
    const authoredHeight = 'auto'
    track.style.height = authoredHeight
    Object.defineProperty(track, 'offsetHeight', { value: 100 })
    track.getClientRects = () => layoutBox ? [{}] : []
    let reads = 0
    track.ownerDocument = { defaultView: { getComputedStyle(element) {
      assert.equal(element, track)
      reads++
      return { height }
    } } }
    try {
      carousel.next()
      assert.equal(track.style.height, expected, height + ' layout=' + layoutBox)
      assert.equal(reads, layoutBox ? 1 : 0)
      frame(120)
      assert.equal(track.style.height, authoredHeight)
      assert.equal(carousel.getIndex(), 1)
      carousel.prev()
      assert.equal(track.style.height, expected)
      carousel.goTo(2) // Supersede the fade; the replacement restores the original sizing.
      frame(120)
      assert.equal(track.style.height, authoredHeight)
      assert.equal(carousel.getIndex(), 2)
      carousel.prev()
      carousel.update({ gap: 1 }) // Rebuilding finite layout owns its normal height reset.
      assert.equal(track.style.height, '')
      assert.equal(carousel.getRenderState().phase, 'idle')
    } finally { carousel.destroy() }
  }
})

test('vertical fade still freezes the measured viewport without querying horizontal CSSOM', () => {
  const { carousel, track } = mount(300, 3, { orientation: 'vertical', viewportHeight: 140,
    transition: 'fade', transitionDuration: 100 })
  const measuredHeight = track.style.height
  assert.equal(measuredHeight, '20px') // The controlled Element reports offsetHeight=20.
  track.getClientRects = () => [{}]
  track.ownerDocument = { defaultView: { getComputedStyle() { throw new Error('unexpected horizontal CSSOM') } } }
  try {
    carousel.next()
    assert.equal(track.style.height, measuredHeight)
    frame(120)
    assert.equal(track.style.height, measuredHeight)
    assert.equal(carousel.getIndex(), 1)
  } finally { carousel.destroy() }
})

test('retiring arrows cannot remove replacement hover policy during synchronous button cleanup', () => {
  for (const priorHide of [false, true]) for (const replacementHide of [false, true]) {
    for (const direction of ['prev', 'next']) {
      const prior = createArrows({ hideOnIdle: priorHide, hideOnEdge: false,
        prevHTML: direction === 'prev' ? '<replacement-arrow></replacement-arrow>' : 'Previous',
        nextHTML: direction === 'next' ? '<replacement-arrow></replacement-arrow>' : 'Next' })
      const { carousel, viewport } = mount(300, 3, { plugins: [prior], transitionDuration: 0 })
      const removed = viewport.querySelector('.carousel__arrow--' + direction)
      const oldButtons = viewport.children.slice(1)
      const originalRemove = removed.remove.bind(removed)
      const replacement = createArrows({ hideOnIdle: replacementHide, hideOnEdge: false,
        prevHTML: 'Previous', nextHTML: 'Next' })
      let disconnected = 0
      removed.remove = () => {
        originalRemove()
        if (++disconnected === 1) carousel.use(replacement)
      }
      try {
        assert.equal(carousel.unuse('arrows'), true)
        assert.equal(disconnected, 1)
        assert.equal(carousel.getPlugin('arrows'), replacement)
        assert.equal(viewport.classList.contains('carousel__viewport--arrows-on-hover'), replacementHide,
          JSON.stringify({ priorHide, replacementHide, direction }))
        assert.ok(oldButtons.every(button => button.parentNode === null))
        assert.equal(viewport.children.length, 3)
        viewport.querySelector('.carousel__arrow--next').dispatchEvent({ type: 'click' })
        assert.equal(carousel.getIndex(), 1)
        assert.equal(carousel.unuse('arrows'), true)
        assert.equal(viewport.classList.contains('carousel__viewport--arrows-on-hover'), false)
        assert.equal(viewport.children.length, 1)
      } finally { carousel.destroy() }
    }
  }
})

test('fade owns inherited pointer targeting only during transparent endpoint frames', () => {
  const { carousel } = mount(300, 2, { transition: 'fade', transitionDuration: 100 })
  const slides = carousel.getSlideElements()
  const pointer = () => slides.map(slide => slide.style.getPropertyValue('pointer-events'))
  slides[1].style.setProperty('pointer-events', 'auto')
  const finals = []
  carousel.on('render', state => {
    if (state.phase === 'animation' && state.transitionProgress === 1) finals.push(pointer())
  })
  try {
    carousel.next()
    assert.deepEqual(pointer(), ['', 'none'])
    frame(20)
    assert.deepEqual(pointer(), ['', 'auto'])
    frame(100)
    assert.deepEqual(finals, [['none', 'auto']])
    assert.deepEqual(pointer(), ['', 'auto'])
    carousel.prev()
    assert.deepEqual(pointer(), ['none', 'auto'])
    carousel.update({ gap: 8 })
    assert.deepEqual(pointer(), ['', 'auto'])
  } finally { carousel.destroy() }
})

test('built-in focus effect skips a nested carousel direct child without losing owned effects', async () => {
  const { createFocusEffect } = await import('../src/index.js')
  const { carousel, track } = mount(300, 3, { transitionDuration: 0 })
  const cards = track.children.map(slide => slide.appendChild(new Element('article')))
  cards[0].style.setProperty('opacity', '0.25')
  const nested = new Carousel(carousel.getSlideElement(0), [{ content: 'nested A' }, { content: 'nested B' }], {
    transitionDuration: 0,
  })
  const nestedRoot = carousel.getSlideElement(0).querySelector('.carousel')
  const errors = []
  const effect = createFocusEffect({ scale: .8, opacity: .5, offset: 16 })
  carousel.on('effect:error', value => errors.push(value.error.message))
  try {
    carousel.use(effect)
    assert.deepEqual(errors, [])
    assert.equal(cards[0].style.scale, '1')
    assert.equal(cards[1].style.scale, '0.8')
    carousel.next()
    assert.equal(cards[0].style.opacity, '0.5')
    assert.equal(cards[1].style.opacity, '1')
    assert.equal(nestedRoot.style.getPropertyValue('scale'), '')
    carousel.unuse(effect.name)
    assert.equal(cards[0].style.opacity, '0.25')
    assert.equal(nested.getIndex(), 0)
  } finally { nested.destroy(); carousel.destroy() }
})

test('unmeasured finite custom geometry retains a logical start until physical bounds exist', () => {
  const proportional = { name: 'proportional', measure({ viewportSize, count }) {
    const size = viewportSize / 2
    return { slides: Array.from({ length: count }, (_, index) => ({ offset: index * size, size })) }
  } }
  for (const loop of [false, true]) {
    for (const startIndex of [3, 4]) {
      const { host, carousel } = mount(0, 5, {
        loop, geometry: proportional, slidesPerView: 2, startIndex, transitionDuration: 0,
      })
      try {
        assert.equal(carousel.getNavigationGeometry().viewportSize, 0)
        assert.equal(carousel.getNavigationGeometry().loopLength, 0)
        assert.equal(carousel.getIndex(), startIndex)
        host.width = 300
        ResizeObserver.flush()
        frame(16)
        assert.equal(carousel.getIndex(), loop ? startIndex : Math.min(startIndex, 3))
      } finally { carousel.destroy() }
    }
  }

  const degenerate = { name: 'intentionally-zero', measure({ count }) {
    return { slides: Array.from({ length: count }, () => ({ offset: 0, size: 0 })) }
  } }
  const visible = mount(300, 5, { geometry: degenerate, startIndex: 3 })
  try { assert.equal(visible.carousel.getIndex(), 0) }
  finally { visible.carousel.destroy() }
  const hidden = mount(0, 5, { geometry: degenerate, startIndex: 3 })
  try {
    assert.equal(hidden.carousel.getIndex(), 3)
    hidden.host.width = 300
    ResizeObserver.flush()
    frame(16)
    assert.equal(hidden.carousel.getIndex(), 0)
  } finally { hidden.carousel.destroy() }
})

test('idle motion preference changes publish a fresh frame without navigation', async () => {
  const { createFocusEffect } = await import('../src/index.js')
  const original = window.matchMedia
  const listeners = new Set()
  const preference = {
    matches: false,
    addEventListener(name, listener) { if (name === 'change') listeners.add(listener) },
    removeEventListener(name, listener) { if (name === 'change') listeners.delete(listener) },
    set(matches) { this.matches = matches; for (const listener of [...listeners]) listener({ matches }) },
  }
  window.matchMedia = query => query.includes('prefers-reduced-motion') ? preference : original(query)
  const { carousel, track } = mount(300, 3, { transitionDuration: 0 })
  const cards = track.children.map(slide => slide.appendChild(new Element('article')))
  const effect = createFocusEffect({ scale: .8, opacity: .5, offset: 16 })
  const frames = [], changes = []
  try {
    carousel.use(effect)
    const previous = carousel.getRenderState()
    carousel.on('render', frame => frames.push(frame))
    carousel.on('slide:change', event => changes.push(event))
    assert.equal(cards[1].style.scale, '0.8')
    assert.equal(previous.reducedMotion, false)
    preference.set(true)
    assert.equal(carousel.getRenderState().reducedMotion, true)
    assert.equal(previous.reducedMotion, false)
    assert.equal(frames.length, 1)
    assert.equal(frames[0], carousel.getRenderState())
    assert.equal(frames[0].position, previous.position)
    assert.equal(frames[0].phase, 'idle')
    assert.equal(cards[1].style.scale, '1')
    assert.equal(cards[1].style.translate, '0 0px')
    preference.set(false)
    assert.equal(carousel.getRenderState().reducedMotion, false)
    assert.equal(cards[1].style.scale, '0.8')
    assert.equal(frames.length, 2)
    assert.deepEqual(changes, [])
    carousel.destroy()
    assert.equal(listeners.size, 0)
    preference.set(true)
    assert.equal(frames.length, 2)
  } finally { carousel.destroy(); window.matchMedia = original }
})


test('expanded loop keeps every visible occurrence covered during a partial swipe', () => {
  const probe = { name: 'probe', install(ctx) { this.ctx = ctx } }
  const { carousel, host } = mount(1400, 4, {
    layout: 'expand', expandVisible: 3, expandRatio: 1, expandPeek: 175,
    loop: true, gap: 0, transitionDuration: 0, plugins: [probe],
  })
  try {
    const originals = carousel.getSlideElements()
    const cover = phase => {
      probe.ctx.setPositionDrag(probe.ctx.getStep() * phase)
      const frame = carousel.getRenderState()
      const intervals = frame.slides.map(s => [Math.max(0, s.offset), Math.min(frame.viewportSize, s.offset + s.size)])
        .filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0])
      let end = 0
      for (const [left, right] of intervals) {
        assert.ok(Math.abs(left - end) < 1e-6, `uncovered viewport at ${phase}: ${end} to ${left}`)
        end = right
      }
      assert.ok(Math.abs(end - frame.viewportSize) < 1e-6, `uncovered viewport at ${phase}: ${end} to ${frame.viewportSize}`)
      assert.deepEqual(carousel.getSlideElements(), originals)
      assert.ok(frame.slides.filter(s => s.isCopy).every(s => s.element.getAttribute('aria-hidden') === 'true'))
    }
    cover(0); cover(.5); cover(.9)
    host.width = 700
    ResizeObserver.flush(); frame(16)
    for (const phase of [0, .1, .5, .9, .99, 1, 3.9]) cover(phase)
    carousel.update({ layout: 'standard' })
    assert.deepEqual(carousel.getSlideElements(), originals)
    assert.equal(carousel.getRenderState().slides.length, 4)
  } finally { carousel.destroy() }
})

test('expanded loop prefers a visible original over an entirely offscreen nearest occurrence', () => {
  const { carousel } = mount(240, 4, {
    layout: 'expand', expandVisible: 1, expandRatio: 4, expandPeek: 60,
    loop: true, gap: 0, transitionDuration: 0,
  })
  try {
    const frame = carousel.getRenderState()
    const original = frame.slides.find(s => s.index === 2 && !s.isCopy)
    assert.ok(original.visible > 0)
    assert.ok(Math.abs(frame.slides.reduce((sum, s) => sum + s.visible * s.size, 0) - 240) < 1e-6)
  } finally { carousel.destroy() }
})


test('expanded loop refreshes its copy capacity only when the measured viewport requires it', () => {
  const probe = { name: 'probe', install(ctx) { this.ctx = ctx } }
  const { carousel, host } = mount(1400, 4, {
    layout: 'expand', expandVisible: 2.4, expandRatio: 2.5, expandPeek: 60,
    loop: true, gap: 0, transitionDuration: 0, plugins: [probe],
  })
  try {
    const originals = carousel.getSlideElements()
    const navigation = []
    carousel.on('slide:change', index => navigation.push(index))
    assert.equal(carousel.getRenderState().slides.length, 4)
    host.width = 240
    ResizeObserver.flush(); frame(16)
    const firstCopies = carousel.getRenderState().slides.filter(s => s.isCopy).map(s => s.element)
    assert.equal(firstCopies.length, 4)
    for (const phase of [0, .1, .5, .9, .99, 1, 3.9]) {
      probe.ctx.setPositionDrag(probe.ctx.getStep() * phase)
      const frame = carousel.getRenderState()
      assert.ok(Math.abs(frame.slides.reduce((sum, s) => sum + s.visible * s.size, 0) - 240) < 1e-6)
      assert.deepEqual(frame.slides.filter(s => s.isCopy).map(s => s.element), firstCopies)
    }
    probe.ctx.setPosition(0)
    host.width = 250
    ResizeObserver.flush(); frame(16)
    assert.deepEqual(carousel.getRenderState().slides.filter(s => s.isCopy).map(s => s.element), firstCopies)
    host.width = 1400
    ResizeObserver.flush(); frame(16)
    assert.equal(carousel.getRenderState().slides.length, 4)
    assert.deepEqual(carousel.getSlideElements(), originals)
    assert.deepEqual(navigation, [])
  } finally { carousel.destroy() }
})

test('expanded loop does not add an unbounded allocation for extraordinarily dense geometry', () => {
  const { carousel } = mount(700, 4, {
    layout: 'expand', expandVisible: 2.5, expandRatio: 1e9, expandPeek: 175,
    loop: true, gap: 0, transitionDuration: 0,
  })
  try {
    assert.equal(carousel.getRenderState().slides.length, 4)
    assert.equal(carousel.getSlideElements().length, 4)
  } finally { carousel.destroy() }
})


test('decorative snapshots restore captured scroll coordinates in one immediate operation', () => {
  const previous = Element.prototype.scrollTo
  const scrolls = new Map()
  Element.prototype.scrollTo = function ({ left, top, behavior }) {
    scrolls.set(this, { left, top, behavior })
    if (behavior === 'instant') { this.scrollLeft = left; this.scrollTop = top }
  }
  let captured
  const { carousel, viewport, track } = mount(300, 2, {
    transitionDuration: 100, transition: { kind: 'surfaces', name: 'scroll-probe', createSurfaces(context) {
      captured = context; return { render() {} }
    } },
  })
  viewport.ownerDocument = document
  try {
    const source = track.children[0]
    const inner = source.appendChild(new Element('div'))
    inner.className = 'scrollable'
    source.scrollLeft = 10; source.scrollTop = 20
    inner.scrollLeft = -125; inner.scrollTop = 90
    carousel.next()
    const copy = captured.from.querySelector('.scrollable')
    assert.deepEqual(scrolls.get(captured.from), { left: 10, top: 20, behavior: 'instant' })
    assert.deepEqual(scrolls.get(copy), { left: -125, top: 90, behavior: 'instant' })
    assert.deepEqual([copy.scrollLeft, copy.scrollTop], [-125, 90])
    assert.deepEqual([inner.scrollLeft, inner.scrollTop], [-125, 90])
    assert.equal(captured.from.inert, true)
  } finally {
    carousel.destroy()
    if (previous === undefined) delete Element.prototype.scrollTo
    else Element.prototype.scrollTo = previous
  }
})


test('decorative snapshot scroll restoration keeps the coordinate fallback in a partial DOM', () => {
  let captured
  const { carousel, viewport, track } = mount(300, 2, {
    transitionDuration: 100, transition: { kind: 'surfaces', name: 'scroll-fallback', createSurfaces(context) {
      captured = context; return { render() {} }
    } },
  })
  viewport.ownerDocument = document
  try {
    const source = track.children[0]
    const inner = source.appendChild(new Element('div'))
    inner.className = 'scrollable'
    source.scrollLeft = 10; source.scrollTop = 20
    inner.scrollLeft = -125; inner.scrollTop = 90
    carousel.next()
    const copy = captured.from.querySelector('.scrollable')
    assert.deepEqual([captured.from.scrollLeft, captured.from.scrollTop], [10, 20])
    assert.deepEqual([copy.scrollLeft, copy.scrollTop], [-125, 90])
    assert.deepEqual([inner.scrollLeft, inner.scrollTop], [-125, 90])
  } finally { carousel.destroy() }
})


test('fade retires its transition suppression without overwriting newer authored transition', () => {
  const { carousel } = mount(300, 2, { transition: 'fade', transitionDuration: 100 })
  const slide = carousel.getSlideElement(0)
  try {
    slide.style.setProperty('transition', 'color 200ms')
    carousel.next()
    assert.equal(slide.style.getPropertyValue('transition'), 'none')
    slide.style.setProperty('transition', 'background-color 300ms')
    frame(120)
    assert.equal(slide.style.getPropertyValue('transition'), 'background-color 300ms')
    carousel.prev()
    assert.equal(slide.style.getPropertyValue('transition'), 'none')
    carousel.update({ gap: 8 })
    assert.equal(slide.style.getPropertyValue('transition'), 'background-color 300ms')
  } finally { carousel.destroy() }
})


for (const kind of ['cover', 'surfaces']) {
  test(`an active ${kind} transition reports its captured name when cleanup changes the definition`, () => {
    for (const stage of ['initial', 'render', 'destroy', 'cancel']) {
      const primary = new Error('primary ' + stage)
      let readable = true, armed = true, cleaned = 0
      const fail = () => { readable = false; throw primary }
      const create = () => ({
        render(progress) {
          if (armed && (stage === 'initial' && progress === 0 || stage === 'render' && progress > 0)) fail()
        },
        destroy() {
          cleaned++
          if (armed && ['destroy', 'cancel'].includes(stage)) fail()
        },
      })
      const transition = { kind, get name() {
        if (!readable) throw new Error('secondary name access')
        return 'active-' + kind
      }, ...(kind === 'cover' ? { create } : { createSurfaces: create }) }
      const { carousel, viewport } = mount(300, 3, { loop: true, transition, transitionDuration: 100 })
      viewport.ownerDocument = document
      const { events, errors } = observeTransitionLifecycle(carousel)
      try {
        assert.doesNotThrow(() => carousel.next())
        if (stage === 'cancel') {
          frame(20)
          assert.doesNotThrow(() => carousel.update({ gap: 8, transition: 'slide', transitionDuration: 0 }))
        } else if (stage !== 'initial') assert.doesNotThrow(() => frame(stage === 'render' ? 20 : 120))
        assert.deepEqual(errors, [primary], stage)
        assert.deepEqual(events, stage === 'cancel'
          ? ['start:1', 'error:active-' + kind]
          : ['start:1', 'error:active-' + kind, 'end:1', 'change:0:1'], stage)
        assert.equal(viewport.querySelector('.carousel__transition'), null)
        assert.equal(carousel.getRenderState().phase, 'idle', stage)
        assert.equal(carousel.getIndex(), stage === 'cancel' ? 0 : 1, stage)
        assert.equal(cleaned, 1, stage)
        readable = true; armed = false
        carousel.next()
        frame(120)
        assert.equal(carousel.getIndex(), stage === 'cancel' ? 1 : 2, stage)
      } finally { readable = true; armed = false; carousel.destroy() }
    }
  })
}


for (const kind of ['cover', 'surfaces']) {
  test(`destroy retires an active ${kind} transition despite a failing error reporter`, async () => {
    const original = console.error
    const primary = new Error('ordinary transition cleanup failure')
    const secondary = new Error('application logger failure')
    const cases = []
    try {
      for (const logger of ['normal', 'throws', 'thenable']) {
        const reports = []
        let transitionCleanup = 0, pluginCleanup = 0, destroyEvents = 0, adopted = 0
        const create = () => ({
          render() {},
          destroy() { transitionCleanup++; throw primary },
        })
        const plugin = { name: 'observed-owner', install() {}, destroy() { pluginCleanup++ } }
        const observers = ResizeObserver.instances.size
        const { carousel, host, viewport } = mount(300, 3, {
          transitionDuration: 100, plugins: [plugin],
          transition: { kind, name: 'retiring', ...(kind === 'cover' ? { create } : { createSurfaces: create }) },
        })
        viewport.ownerDocument = document
        carousel.on('destroy', () => destroyEvents++)
        carousel.next()
        assert.equal(carousel.getRenderState().phase, 'animation')
        console.error = function (message, error) {
          reports.push([message, error, this === console])
          if (logger === 'throws') throw secondary
          if (logger === 'thenable') return { then(_, reject) { adopted++; reject(secondary) } }
        }
        let thrown = null
        try { carousel.destroy() } catch (error) { thrown = error }
        carousel.destroy()
        await new Promise(resolve => setImmediate(resolve))
        cases.push({ logger, thrown, transitionCleanup, pluginCleanup, destroyEvents, adopted,
          retired: host.children.length === 0,
          observers: ResizeObserver.instances.size === observers,
          reported: reports.length === 1 && reports[0][0] === 'Carousel: transition "retiring" failed' &&
            reports[0][1] === primary && reports[0][2],
        })
      }
    } finally { console.error = original }
    assert.deepEqual(cases, ['normal', 'throws', 'thenable'].map(logger => ({
      logger, thrown: null, transitionCleanup: 1, pluginCleanup: 1, destroyEvents: 1,
      adopted: logger === 'thenable' ? 1 : 0, retired: true, observers: true, reported: true,
    })))
  })
}
