import test from 'node:test'
import assert from 'node:assert/strict'
import { Carousel } from '../src/Carousel.js'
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
globalThis.document = { createElement: tag => new Element(tag), getElementById: () => null, querySelector: () => null, body: new Element('body') }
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

function createCarousel(t, options = {}, data = ['a', 'b', 'c'].map(id => ({ id, content: id }))) {
  const host = new Element()
  host.width = 400
  const carousel = new Carousel(host, data, { startIndex: 1, transitionDuration: 0, ...options })
  t.after(() => carousel.destroy())
  return { carousel, data, host }
}

const nestedMutations = {
  metadata: carousel => carousel.updateSlide(0, { meta: { updated: true } }),
  refresh: carousel => carousel.refresh(0),
  options: carousel => carousel.update({ gap: 4 }),
  move: carousel => carousel.moveSlide(0, 1),
  remove: carousel => carousel.removeSlide(0),
  add: carousel => carousel.addSlide({ id: 'new', content: 'New' }, 0),
  set: carousel => carousel.setSlides(carousel.getSlides()),
}

for (const loop of [false, true]) {
  for (const [name, mutate] of Object.entries(nestedMutations)) {
    test(`${loop ? 'loop' : 'finite'} collection selection survives nested ${name} before DOM reconciliation`, t => {
      const { carousel, data } = createCarousel(t, { loop })
      const original = carousel.getSlideElement()
      let positionalIndex
      carousel.once('render:reset', () => { positionalIndex = carousel.getIndex(); mutate(carousel) })

      carousel.setSlides([data[2], data[0], data[1]])

      assert.equal(positionalIndex, 1, 'getIndex retains its public positional semantics during reset')
      assert.equal(carousel.getSlide().id, 'b')
      assert.equal(carousel.getSlideElement(), original)
      assert.equal(carousel.getIndex(), carousel.getSlides().findIndex(slide => slide.id === 'b'))
    })
  }
}

test('a pending selection distinguishes repeated slide occurrences without public ids', t => {
  const repeated = { content: () => new Element('input') }
  const other = { content: 'Other' }
  const { carousel } = createCarousel(t, {}, [repeated, repeated, other])
  const selected = carousel.getSlideElement()
  carousel.once('render:reset', () => carousel.updateSlide(0, { meta: { revised: true } }))

  carousel.setSlides([other, repeated, repeated])

  assert.equal(carousel.getIndex(), 2)
  assert.equal(carousel.getSlideElement(), selected)
})

test('removing the pending selected key uses its new collection index for fallback', t => {
  const data = ['a', 'b', 'c', 'd'].map(id => ({ id, content: id }))
  const { carousel } = createCarousel(t, {}, data)
  carousel.once('render:reset', () => carousel.removeSlide(3))

  carousel.setSlides([data[3], data[2], data[0], data[1]])

  assert.deepEqual(carousel.getSlides().map(slide => slide.id), ['d', 'c', 'a'])
  assert.equal(carousel.getSlide().id, 'a')
  assert.equal(carousel.getIndex(), 2)
})

test('a completed child reconciliation cannot restore its superseded parent selection', t => {
  const data = ['a', 'b', 'c', 'd'].map(id => ({ id, content: id }))
  const { carousel } = createCarousel(t, {}, data)
  carousel.once('render:reset', () => {
    carousel.update({ slidesPerView: 4 })
    assert.equal(carousel.getSlide().id, 'd', 'the child clamps selection to its first visible page')
    carousel.update({ slidesPerView: 1 })
  })

  carousel.setSlides([data[3], data[2], data[0], data[1]])

  assert.equal(carousel.getSlide().id, 'd')
  assert.equal(carousel.getIndex(), 0)
})

test('resource cleanup inherits the pending key when it mutates a reordered collection', t => {
  let carousel, armed = false, disposed = 0
  const data = [{ id: 'a', content: () => ({ element: new Element('input'), destroy() {
    disposed++
    if (armed) { armed = false; carousel.updateSlide(0, { meta: { revised: true } }) }
  } }) }, { id: 'b', content: 'B' }, { id: 'c', content: 'C' }]
  ;({ carousel } = createCarousel(t, {}, data))
  const selected = carousel.getSlideElement()
  armed = true

  carousel.setSlides([data[2], { ...data[0], content: 'Replacement A' }, data[1]])

  assert.equal(carousel.getSlide().id, 'b')
  assert.equal(carousel.getSlideElement(), selected)
  assert.equal(disposed, 1)
  assert.equal(carousel.getSlideElement(1).innerHTML, 'Replacement A')
})

test('transition teardown cannot address old wrappers after new collection data is published', t => {
  let carousel, armed = false
  const created = [0, 0, 0]
  const data = ['a', 'b', 'c'].map((id, index) => ({ id, content: () => {
    created[index]++
    return new Element('input')
  } }))
  const transition = { name: 'teardown-mutation', create() { return {
    render() {}, destroy() {
      if (armed) { armed = false; carousel.updateSlide(0, { meta: { revised: true } }) }
    },
  } } }
  ;({ carousel } = createCarousel(t, { transition, transitionDuration: 100 }, data))
  const originals = carousel.getSlideElements()
  const firstContent = originals[0].firstChild
  firstContent.value = 'Keep user edit'
  carousel.goTo(2)
  armed = true

  carousel.setSlides([data[2], data[0], data[1]])

  assert.equal(carousel.getSlide().id, 'b')
  assert.deepEqual(carousel.getSlideElements(), [originals[2], originals[0], originals[1]])
  assert.equal(carousel.getSlideElement(1).firstChild, firstContent)
  assert.equal(firstContent.value, 'Keep user edit')
  assert.deepEqual(created, [1, 1, 1])
})

test('relative navigation from teardown resolves after the selected key has moved', async t => {
  let carousel, armed = false
  const data = ['a', 'b', 'c', 'd'].map(id => ({ id, content: id }))
  const transition = { name: 'teardown-next', create() { return {
    render() {}, destroy() { if (armed) { armed = false; carousel.next() } },
  } } }
  ;({ carousel } = createCarousel(t, { transition, transitionDuration: 100 }, data))
  carousel.goTo(2)
  armed = true

  carousel.setSlides([data[3], data[0], data[1], data[2]])
  assert.equal(carousel.getSlide().id, 'b')
  await Promise.resolve()
  frame(200)

  assert.equal(carousel.getSlide().id, 'c')
  assert.equal(carousel.getIndex(), 3)
})

test('a nested breakpoint change preserves the pending collection selection', t => {
  const originalMatchMedia = window.matchMedia
  const queries = []
  window.matchMedia = query => {
    const value = { media: query, matches: false, addEventListener(event, handler) { this.handler = handler },
      removeEventListener() {} }
    queries.push(value)
    return value
  }
  t.after(() => { window.matchMedia = originalMatchMedia })
  const { carousel, data } = createCarousel(t, { breakpoints: { 300: { gap: 10 } } })
  carousel.once('render:reset', () => {
    const query = queries.find(query => query.media === '(min-width: 300px)')
    query.matches = true
    query.handler()
  })

  carousel.setSlides([data[2], data[0], data[1]])

  assert.equal(carousel.getSlide().id, 'b')
  assert.equal(carousel.getIndex(), 2)
  assert.equal(carousel.getNavigationGeometry().step, 410)
})

test('indexed and relative navigation follow the current slide after a reorder', t => {
  const { carousel, data } = createCarousel(t, { loop: false })
  carousel.goTo(2)
  assert.equal(carousel.getSlide().id, 'c')
  carousel.setSlides([data[0], data[2], data[1]])
  assert.equal(carousel.getRealIndex(), 1)
  carousel.prev()
  assert.equal(carousel.getSlide().id, 'a')
  carousel.prev()
  assert.equal(carousel.getRealIndex(), 0)
  carousel.next()
  assert.equal(carousel.getSlide().id, 'c')
})

test('continuous scrolling pauses on hover, resumes once and stops at both finite ends', async t => {
  const { createAutoScroll } = await import('../src/plugins/autoScroll.js')
  const { carousel, host } = createCarousel(t, { loop: false, startIndex: 0 })
  const region = host.querySelector('.carousel')
  const scroll = createAutoScroll({ speed: 4000, autoStart: false })
  const visited = []
  carousel.on('slide:change', ({ index }) => visited.push(index))
  carousel.use(scroll)
  scroll.start()
  frame(100)
  assert.equal(carousel.getIndex(), 1)
  region.dispatchEvent({ type: 'mouseenter' })
  frame(1000)
  assert.equal(carousel.getIndex(), 1)
  region.dispatchEvent({ type: 'mouseleave' })
  frame(100)
  frame(100)
  assert.equal(carousel.getIndex(), 2)
  await Promise.resolve()
  scroll.update({ direction: 'backward' })
  scroll.start()
  frame(100)
  frame(100)
  frame(100)
  assert.equal(carousel.getIndex(), 0)
  assert.deepEqual(visited, [1, 2, 1, 0])
  scroll.stop()
  carousel.destroy()
  frame(500)
  assert.equal(scroll.isActive(), false)
})

test('breakpoints follow legacy MediaQueryList changes and detach on destroy', t => {
  const matchMedia = window.matchMedia
  t.after(() => { window.matchMedia = matchMedia })
  const listeners = new Set()
  const query = {
    matches: false,
    addListener(listener) { listeners.add(listener) },
    removeListener(listener) { listeners.delete(listener) },
  }
  window.matchMedia = media => media === '(min-width: 300px)' ? query : matchMedia(media)
  const { carousel } = createCarousel(t, { breakpoints: { 300: { gap: 10 } } })
  query.matches = true
  for (const listener of listeners) listener(query)
  assert.equal(carousel.getNavigationGeometry().step, 410)
  carousel.destroy()
  assert.equal(listeners.size, 0)
})

test('auto scroll responds to legacy reduced motion changes until uninstall', t => {
  const matchMedia = window.matchMedia
  t.after(() => { window.matchMedia = matchMedia })
  const listeners = new Set()
  const query = {
    matches: false,
    addListener(listener) { listeners.add(listener) },
    removeListener(listener) { listeners.delete(listener) },
  }
  window.matchMedia = media => media.includes('prefers-reduced-motion') ? query : matchMedia(media)
  const scroll = createAutoScroll()
  const { carousel } = createCarousel(t, { loop: true, plugins: [scroll] })
  query.matches = true
  for (const listener of listeners) listener(query)
  assert.equal(scroll.getState().reducedMotion, true)
  assert.equal(scroll.getState().running, false)
  carousel.unuse(scroll.name)
  // The core now owns one independent preference subscription for render
  // snapshots. Uninstall still releases the playback controller's listener.
  assert.equal(listeners.size, 1)
  query.matches = false
  for (const listener of listeners) listener(query)
  assert.equal(carousel.getRenderState().reducedMotion, false)
  assert.equal(scroll.getState().running, false)
  assert.equal(scroll.getState().available, false)
  carousel.destroy()
  assert.equal(listeners.size, 0)
})

test('continuous scrolling ignores a pointer press already handled by slide content', t => {
  const scroll = createAutoScroll({ pauseOnInteraction: true })
  const { host } = createCarousel(t, { loop: true, plugins: [scroll] })
  const viewport = host.querySelector('.carousel__viewport')
  viewport.dispatchEvent({ type: 'pointerdown', pointerId: 1, button: 0, defaultPrevented: true })
  assert.equal(scroll.getState().running, true)
  viewport.dispatchEvent({ type: 'pointerdown', pointerId: 2, button: 0 })
  assert.equal(scroll.isActive(), false)
})

test('a pending slide patch cannot overwrite the successor when a getter removes the target', t => {
  const { carousel } = createCarousel(t)
  const successor = carousel.getSlideElement(2)
  const changes = []
  carousel.on('slides:change', event => changes.push(event.type))

  carousel.updateSlide(1, {
    get content() {
      carousel.removeSlide(1)
      return 'Obsolete'
    },
  })

  assert.deepEqual(carousel.getSlides().map(slide => slide.id), ['a', 'c'])
  assert.equal(carousel.getSlideElement(), successor)
  assert.deepEqual(changes, ['remove'])
})

test('a slide patch cannot supply a different id after validation', t => {
  const { carousel } = createCarousel(t)
  let reads = 0
  carousel.updateSlide(1, {
    get id() { return ++reads === 1 ? 'b' : 'c' },
    thumb: 'new.jpg',
  })
  assert.deepEqual(carousel.getSlides().map(slide => slide.id), ['a', 'b', 'c'])
  assert.equal(carousel.getSlide().thumb, 'new.jpg')
  assert.equal(reads, 1)
})

test('slide updates preserve an id provided by a class accessor', t => {
  class Card {
    content = 'Card'
    get id() { return 'card' }
  }
  const { carousel } = createCarousel(t, { startIndex: 0 }, [new Card()])
  carousel.updateSlide(0, { thumb: 'after.jpg' })
  assert.equal(carousel.getSlide().id, 'card')
  assert.equal(carousel.getSlide().thumb, 'after.jpg')
})

test('navigation and slide updates work without Object.hasOwn and Array.at', t => {
  const hasOwn = Object.getOwnPropertyDescriptor(Object, 'hasOwn')
  const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at')
  try {
    delete Object.hasOwn
    delete Array.prototype.at
    const { carousel } = createCarousel(t, {
      geometry: {
        name: 'cards',
        measure: ({ slides }) => ({ slides: slides.map(({ index }) => ({ offset: index * 450, size: 400 })) }),
      },
    })
    carousel.updateSlide(1, { thumb: 'after.jpg' })
    assert.equal(carousel.getSlide().thumb, 'after.jpg')
    assert.equal(carousel.getNavigationGeometry().indexToPosition(2), 900)
  } finally {
    Object.defineProperty(Object, 'hasOwn', hasOwn)
    Object.defineProperty(Array.prototype, 'at', at)
  }
})

test('slides:change describes the applied fields even if a getter deletes itself', t => {
  const { carousel } = createCarousel(t)
  let fields
  carousel.on('slides:change', event => { fields = event.fields })
  carousel.updateSlide(1, {
    get content() { delete this.content; return 'Updated' },
  })
  assert.equal(carousel.getSlide().content, 'Updated')
  assert.deepEqual(fields, ['content'])
})

test('metadata patches retain class-backed content and lazy state', t => {
  class Card {
    get content() { return 'Card' }
    get lazy() { return true }
    get thumb() { return 'card.jpg' }
  }
  const { carousel } = createCarousel(t, { startIndex: 0 }, [new Card()])
  carousel.updateSlide(0, { meta: { title: 'Title' } })
  assert.deepEqual(carousel.getSlide(), {
    content: 'Card', lazy: true, thumb: 'card.jpg', meta: { title: 'Title' },
  })
})

test('an explicit non-enumerable content patch still refreshes the renderer', t => {
  let renders = 0
  const content = () => { renders++; return new Element('span') }
  const { carousel } = createCarousel(t, { startIndex: 0 }, [{ content }])
  carousel.updateSlide(0, Object.defineProperty({}, 'content', { value: content }))
  assert.equal(renders, 2)
})

test('all immediate transition families publish the final settled render snapshot', async t => {
  const { createSurfaceCrossfade } = await import('../src/index.js')
  for (const transition of ['slide', 'fade', 'stairs', createSurfaceCrossfade()]) {
    const { carousel } = createCarousel(t, { transition, startIndex: 0 })
    const frames = []
    const events = []
    carousel.on('render', state => frames.push([state.phase, state.transitionProgress, state.selectedIndex]))
    carousel.on('transition:end', () => events.push('end'))
    carousel.on('slide:change', () => events.push('change'))
    carousel.on('motion:idle', () => events.push('idle'))
    carousel.goTo(1)
    await Promise.resolve()
    assert.deepEqual(frames.at(-1), ['idle', null, 1], typeof transition === 'string' ? transition : transition.name)
    assert.deepEqual(events, ['end', 'change', 'idle'])
    assert.equal(carousel.getRenderState().phase, 'idle')
    carousel.destroy()
  }
})

test('cleanup errors identify their retired source rather than another current slide', t => {
  const failingSlide = id => ({ id, content: () => ({
    element: new Element('article'),
    destroy() { throw new Error('Cleanup ' + id) },
  }) })
  const a = failingSlide('a')
  const b = failingSlide('b')
  const { carousel } = createCarousel(t, { startIndex: 0 }, [a, b])
  const errors = []
  const sources = []
  carousel.on('slide:error', ({ index, error, slide, phase }) => {
    sources.push(slide)
    errors.push({ index, source: slide?.id, phase, message: error.message, current: carousel.getSlide(index)?.id })
  })
  // A is moved and replaced; B now occupies the retired wrapper's old index.
  carousel.setSlides([b, { id: 'a', content: 'New A' }])
  carousel.removeSlide(0)
  assert.deepEqual(errors, [
    { index: 0, source: 'a', phase: 'cleanup', message: 'Cleanup a', current: 'b' },
    { index: 0, source: 'b', phase: 'cleanup', message: 'Cleanup b', current: 'a' },
  ])
  assert.equal(sources[0], a)
  assert.equal(sources[1], b)

  const broken = { id: 'broken', content() { throw new Error('Factory failed') } }
  carousel.setSlides([broken])
  assert.equal(sources[2], broken)
  assert.deepEqual(errors[2], { index: 0, source: 'broken', phase: 'render', message: 'Factory failed', current: 'broken' })
})

for (const loop of [false, true]) {
  test(`continuous scrolling preserves its fractional slide position across responsive breakpoint changes (loop=${loop})`, async t => {
    const matchMedia = window.matchMedia
    let matches = false
    const listeners = new Set()
    window.matchMedia = query => query === '(min-width: 600px)' ? {
      get matches() { return matches },
      addEventListener(_type, listener) { listeners.add(listener) },
      removeEventListener(_type, listener) { listeners.delete(listener) },
    } : matchMedia(query)
    t.after(() => { window.matchMedia = matchMedia })

    const scroll = createAutoScroll({ speed: 200, pauseOnHover: false, pauseOnFocus: false })
    const { carousel } = createCarousel(t, { loop, slidesPerView: 1,
      breakpoints: { 600: { slidesPerView: 2 } }, plugins: [scroll] },
      ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, content: id })))
    assert.equal(scroll.getState().running, true)
    frame(100)
    frame(100)
    frame(100)
    const before = carousel.getRenderState()
    assert.equal(before.position, 460)
    assert.equal(carousel.getNavigationGeometry().step, 400)

    matches = true
    for (const listener of [...listeners]) listener()
    assert.equal(carousel.getNavigationGeometry().step, 200)
    assert.ok(Math.abs(carousel.getRenderState().position - 230) < 1e-8,
      'responsive rebuild must retain the 1.15 logical slide coordinate')
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(scroll.getState().running, true)
    frame(100)
    assert.ok(Math.abs(carousel.getRenderState().position - 250) < 1e-8)

    matches = false
    for (const listener of [...listeners]) listener()
    assert.equal(carousel.getNavigationGeometry().step, 400)
    assert.ok(Math.abs(carousel.getRenderState().position - 500) < 1e-8)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(scroll.getState().running, true)
  })
}

test('core option updates merge one accessor snapshot into the current selection and configuration', t => {
  const { carousel, host } = createCarousel(t)
  const target = carousel.getSlideElement(2)
  let reads = 0
  carousel.update({
    get gap() {
      reads++
      carousel.update({ ariaLabel: 'Updated gallery' })
      carousel.goTo(2)
      return 24
    },
  })
  assert.equal(reads, 1)
  assert.equal(carousel.getIndex(), 2)
  assert.equal(carousel.getSlideElement(), target)
  assert.equal(host.querySelector('.carousel').getAttribute('aria-label'), 'Updated gallery')
  assert.equal(carousel.getRenderState().step, 424)
})

test('breakpoint patch accessors are captured once before reading current base options', t => {
  const { carousel, host } = createCarousel(t)
  let mapReads = 0, fieldReads = 0
  carousel.update({
    get breakpoints() {
      mapReads++
      return {
        600: {
          get gap() {
            fieldReads++
            carousel.update({ ariaLabel: 'Responsive gallery' })
            carousel.goTo(2)
            return 15
          },
        },
      }
    },
  })
  assert.equal(mapReads, 1)
  assert.equal(fieldReads, 1)
  assert.equal(carousel.getIndex(), 2)
  assert.equal(host.querySelector('.carousel').getAttribute('aria-label'), 'Responsive gallery')
})

test('an option getter may dispose its carousel without reviving the outer update', t => {
  const { carousel, host } = createCarousel(t)
  let destroyed = 0
  carousel.on('destroy', () => destroyed++)
  carousel.update({
    get breakpoints() { carousel.destroy(); return { 600: { gap: 10 } } },
  })
  assert.equal(destroyed, 1)
  assert.equal(carousel.getRenderState(), null)
  assert.equal(host.children.length, 0)
})

test('option snapshot failures leave nested successful updates intact and retain breakpoint validation', t => {
  const { carousel, host } = createCarousel(t)
  const failure = new Error('option read failed')
  assert.throws(() => carousel.update({
    get gap() { carousel.goTo(2); carousel.update({ ariaLabel: 'Nested label' }); return 24 },
    get slidesPerView() { throw failure },
  }), error => error === failure)
  assert.equal(carousel.getIndex(), 2)
  assert.equal(host.querySelector('.carousel').getAttribute('aria-label'), 'Nested label')
  assert.equal(carousel.getRenderState().step, 400)
  const forbidden = Object.defineProperty({}, 'plugins', { value: [] })
  for (const breakpoints of [null, [], { 1: null }, { 1: [] }, { 1: forbidden }, { '-1': {} }]) {
    assert.throws(() => carousel.update({ breakpoints }))
    assert.equal(carousel.getIndex(), 2)
    assert.equal(carousel.getRenderState().step, 400)
  }
  carousel.update({ gap: 12, breakpoints: { 600: { gap: 25 } } })
  carousel.update({ ariaLabel: 'Base label' })
  assert.equal(carousel.getRenderState().step, 412)
  carousel.update({ breakpoints: undefined })
  assert.equal(carousel.getRenderState().step, 412)
})

test('transition setup accessor failures report once and settle without locking navigation', t => {
  for (const kind of ['cover', 'surfaces']) for (const stage of ['lookup', 'construction']) {
    let armed = false, reads = 0
    const failure = new Error(kind + ':' + stage)
    const create = () => ({ render() {} })
    const definition = {
      kind,
      get name() {
        if (armed && stage === 'construction' && ++reads === 3) throw failure
        return 'setup-' + kind
      },
      get [kind === 'cover' ? 'create' : 'createSurfaces']() {
        if (armed && stage === 'lookup') throw failure
        return create
      },
    }
    const { carousel, host } = createCarousel(t, { transition: definition, transitionDuration: 100, loop: true })
    const events = []
    carousel.on('transition:error', ({ name, error }) => events.push(['error', name, error]))
    carousel.on('transition:end', ({ index }) => events.push(['end', index]))
    carousel.on('slide:change', ({ index }) => events.push(['change', index]))
    armed = true
    assert.doesNotThrow(() => carousel.next())
    assert.equal(carousel.getIndex(), 2)
    assert.deepEqual(events, [['error', 'setup-' + kind, failure], ['end', 2], ['change', 2]])
    assert.equal(carousel.getRenderState().phase, 'idle')
    assert.equal(host.querySelector('.carousel__transition'), null)
    armed = false
    // This small DOM fixture normally uses global document as its fallback;
    // a real surface owner receives its viewport's document explicitly.
    host.querySelector('.carousel__viewport').ownerDocument = globalThis.document
    carousel.next()
    frame(150)
    assert.equal(carousel.getIndex(), 0)
    assert.deepEqual(events.slice(3), [['end', 0], ['change', 0]])
    carousel.destroy()
  }
})
