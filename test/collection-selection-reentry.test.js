import test from 'node:test'
import assert from 'node:assert/strict'
import { Carousel } from '../src/Carousel.js'
import { Element } from '../tests/fixture-element.js'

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
