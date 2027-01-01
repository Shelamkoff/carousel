import test from 'node:test'
import assert from 'node:assert/strict'
import { createSwipe } from '../src/plugins/swipe.js'
import { createKeyboard } from '../src/plugins/keyboard.js'
import { createParallax } from '../src/plugins/parallax.js'
import { createArrows } from '../src/plugins/arrows.js'
import { LoopEngine } from '../src/LoopEngine.js'

function node(tag = 'div') {
  const attributes = new Map()
  const element = Object.assign(new EventTarget(), {
    tagName: tag.toUpperCase(), style: {}, children: [], className: '', parentNode: null,
    closest: () => null,
    setAttribute(name, value) { attributes.set(name, String(value)) },
    getAttribute: name => attributes.get(name) ?? null,
    removeAttribute: name => attributes.delete(name),
    appendChild(child) { child.remove?.(); this.children.push(child); child.parentNode = this; return child },
    insertBefore(child, reference) {
      child.remove?.()
      const index = reference ? this.children.indexOf(reference) : this.children.length
      this.children.splice(index, 0, child)
      child.parentNode = this
      return child
    },
    remove() {
      if (!this.parentNode) return
      this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1)
      this.parentNode = null
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (child.classList?.contains(selector.slice(1))) return child
        const nested = child.querySelector?.(selector)
        if (nested) return nested
      }
      return null
    },
  })
  element.classList = {
    contains: name => element.className.split(' ').includes(name),
    add(...names) { element.className = [...new Set([...element.className.split(' '), ...names])].join(' ') },
    remove(...names) { element.className = element.className.split(' ').filter(name => !names.includes(name)).join(' ') },
  }
  Object.defineProperty(element, 'firstChild', { get: () => element.children[0] ?? null })
  return element
}

function emit(target, type, properties = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  Object.defineProperties(event, Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [key, { value }]),
  ))
  target.dispatchEvent(event)
  return event
}

function fixture({ orientation = 'vertical', count = 5, perView = 1, perScroll = 1, loop = false } = {}) {
  const eventWindow = new EventTarget()
  eventWindow.AbortController = AbortController
  const viewport = node()
  const frames = new Map()
  let frameId = 0
  eventWindow.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId }
  eventWindow.cancelAnimationFrame = id => frames.delete(id)
  const document = { defaultView: eventWindow, body: node('body'), activeElement: null }
  document.createElement = tag => Object.assign(node(tag), { ownerDocument: document })
  document.createElementNS = (_namespace, tag) => document.createElement(tag)
  viewport.ownerDocument = document
  viewport.style.touchAction = 'manipulation'
  const events = new Map()
  const state = { position: 0, index: 0, moves: [], navigations: [], captures: [], releases: [], snaps: [], stops: 0 }
  viewport.setPointerCapture = id => state.captures.push(id)
  viewport.releasePointerCapture = id => state.releases.push(id)
  const engine = loop ? new LoopEngine(count, 100) : null
  const context = {
    options: { orientation },
    getRoot: () => viewport,
    getViewport: () => viewport,
    getSlideCount: () => count,
    getSlidesPerView: () => perView,
    getSlidesPerScroll: () => perScroll,
    getStep: () => 100,
    getIndex: () => state.index,
    getPosition: () => state.position,
    getLoopEngine: () => engine,
    getVisualElements: () => [],
    isLoop: () => loop,
    stopAnimation() { state.stops++ },
    setPositionDrag(position) { state.position = position; state.moves.push(position) },
    snapBack(index) { state.snaps.push(index) },
    goToAfterDrag(...args) { state.navigations.push(args) },
    next() { state.navigations.push('next') },
    prev() { state.navigations.push('prev') },
    goTo(index) { state.navigations.push(index) },
    on(name, handler) {
      if (!events.has(name)) events.set(name, new Set())
      events.get(name).add(handler)
      return () => events.get(name)?.delete(handler)
    },
    emit(name) { for (const handler of [...(events.get(name) ?? [])]) handler() },
  }
  const pointer = (type, x, y, properties = {}) => emit(type === 'pointerdown' ? viewport : eventWindow, type, {
    pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y, ...properties,
  })
  return { context, viewport, eventWindow, state, frames, pointer }
}

test('keyboard uses the live orientation and leaves orthogonal arrow keys to the page', () => {
  const { context, viewport, state } = fixture()
  const keyboard = createKeyboard()
  keyboard.install(context)
  try {
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowLeft' }).defaultPrevented, false)
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowRight' }).defaultPrevented, false)
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowDown' }).defaultPrevented, true)
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowUp' }).defaultPrevented, true)
    context.options.orientation = 'horizontal'
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowDown' }).defaultPrevented, false)
    assert.equal(emit(viewport, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true)
    emit(viewport, 'keydown', { key: 'Home' })
    emit(viewport, 'keydown', { key: 'End' })
    assert.deepEqual(state.navigations, ['next', 'prev', 'next', 0, 4])
  } finally { keyboard.destroy() }
  emit(viewport, 'keydown', { key: 'ArrowRight' })
  assert.equal(state.navigations.length, 5, 'destroy removes the keyboard handler')
})

test('vertical keyboard does not take arrows from shadow editors, shortcuts or composition', () => {
  const { context, viewport, state } = fixture()
  const keyboard = createKeyboard()
  keyboard.install(context)
  try {
    for (const editor of [node('input'), node('textarea'), node('select'), { isContentEditable: true }]) {
      const event = emit(viewport, 'keydown', { key: 'ArrowDown', composedPath: () => [editor, {}, viewport] })
      assert.equal(event.defaultPrevented, false)
    }
    for (const property of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
      assert.equal(emit(viewport, 'keydown', { key: 'ArrowDown', [property]: true }).defaultPrevented, false)
    }
    assert.deepEqual(state.navigations, [])
    emit(viewport, 'keydown', { key: 'ArrowDown', composedPath: () => [node('button'), viewport] })
    assert.deepEqual(state.navigations, ['next'])
  } finally { keyboard.destroy() }
})

for (const initial of [null, '-1', '4']) {
  test(`keyboard restores the application's tabindex ${String(initial)} on removal and reuse`, () => {
    const { context, viewport } = fixture()
    if (initial !== null) viewport.setAttribute('tabindex', initial)
    const keyboard = createKeyboard()
    keyboard.install(context)
    assert.equal(viewport.getAttribute('tabindex'), '0')
    keyboard.destroy()
    assert.equal(viewport.getAttribute('tabindex'), initial)

    viewport.setAttribute('tabindex', '2')
    keyboard.install(context)
    viewport.setAttribute('tabindex', '7')
    keyboard.destroy()
    assert.equal(viewport.getAttribute('tabindex'), '7', 'later application writes retain ownership')
    keyboard.install(context)
    keyboard.destroy()
    assert.equal(viewport.getAttribute('tabindex'), '7', 'reinstallation captures its own current baseline')
  })
}

test('vertical swipe follows Y displacement and only captures after a main-axis drag', () => {
  const { context, viewport, state, pointer } = fixture()
  const swipe = createSwipe()
  swipe.install(context)
  try {
    assert.equal(viewport.style.touchAction, 'pan-x pinch-zoom')
    pointer('pointerdown', 200, 250)
    pointer('pointermove', 201, 247)
    assert.deepEqual(state.captures, [])
    assert.equal(pointer('pointermove', 204, 140).defaultPrevented, true)
    assert.deepEqual(state.moves, [110])
    assert.deepEqual(state.captures, [7])
    pointer('pointerup', 204, 140)
    assert.deepEqual(state.navigations, [[1, 0, undefined, 0]])
    assert.deepEqual(state.releases, [7])
  } finally { swipe.destroy() }
  assert.equal(viewport.style.touchAction, 'manipulation')
})

test('window blur cancels the swipe and a fresh pointer can navigate', () => {
  const { context, eventWindow, pointer, state } = fixture()
  const swipe = createSwipe()
  swipe.install(context)
  try {
    pointer('pointerdown', 0, 100)
    pointer('pointermove', 0, 40)
    emit(eventWindow, 'blur')
    pointer('pointerup', 0, 20)
    assert.deepEqual(state.snaps, [0])
    assert.deepEqual(state.navigations, [])
    assert.deepEqual(state.releases, [7])
    state.position = 0
    pointer('pointerdown', 0, 100, { pointerId: 8 })
    pointer('pointermove', 0, 30, { pointerId: 8 })
    pointer('pointerup', 0, 30, { pointerId: 8 })
    assert.deepEqual(state.navigations.map(args => args[0]), [1])
  } finally { swipe.destroy() }
})

test('vertical swipe yields cross-axis pans, ignores foreign pointers, and cancels on geometry changes', () => {
  const { context, viewport, state, pointer } = fixture()
  const swipe = createSwipe()
  swipe.install(context)
  try {
    pointer('pointerdown', 200, 250)
    assert.equal(pointer('pointermove', 160, 248).defaultPrevented, false)
    pointer('pointerup', 160, 248)
    assert.deepEqual(state.moves, [])
    assert.deepEqual(state.navigations, [])
    assert.deepEqual(state.snaps, [0])

    pointer('pointerdown', 200, 250)
    pointer('pointermove', 200, 50, { pointerId: 8 })
    assert.deepEqual(state.moves, [])
    pointer('pointermove', 200, 190)
    assert.deepEqual(state.moves, [60])
    context.options.orientation = 'horizontal'
    context.emit('resize')
    assert.equal(viewport.style.touchAction, 'pan-y pinch-zoom')
    pointer('pointermove', 20, 20)
    pointer('pointerup', 20, 20)
    assert.deepEqual(state.moves, [60], 'retired pointer cannot continue on the changed axis')
    assert.deepEqual(state.navigations, [])
    assert.equal(emit(viewport, 'click', { detail: 1 }).defaultPrevented, true,
      'a cancelled drag must not activate content at its new screen position')

    state.position = 0
    pointer('pointerdown', 200, 250)
    pointer('pointermove', 120, 252)
    pointer('pointerup', 120, 252)
    assert.deepEqual(state.navigations, [[1, 0, undefined, 0]])
  } finally { swipe.destroy() }
})

test('vertical swipe applies finite resistance using fractional slidesPerView and preserves short loop direction', () => {
  for (const loop of [false, true]) {
    const { context, state, pointer } = fixture({ count: 3, perView: 2.25, perScroll: 2, loop })
    const swipe = createSwipe({ resistance: 0.3 })
    swipe.install(context)
    try {
      pointer('pointerdown', 100, 200)
      pointer('pointermove', 100, 50)
      pointer('pointerup', 100, 50)
      assert.equal(state.position, loop ? 150 : 97.5)
      assert.deepEqual(state.navigations, [[loop ? 2 : 1, 0, 1, 0]])
    } finally { swipe.destroy() }
  }
})

test('swipe leaves built-in controls and composed-path editors in control of their pointer gestures', () => {
  const { context, viewport, state, pointer } = fixture()
  const swipe = createSwipe()
  swipe.install(context)
  try {
    const control = node('button')
    control.closest = selector => selector.includes('.carousel__controls') ? {} : null
    for (const editor of [control, node('input'), node('textarea'), node('select'), { isContentEditable: true }]) {
      pointer('pointerdown', 100, 200, { composedPath: () => [editor, {}, viewport] })
      pointer('pointermove', 100, 50)
      pointer('pointerup', 100, 50)
    }
    assert.equal(state.stops, 0)
    assert.deepEqual(state.moves, [])
    assert.deepEqual(state.navigations, [])
    // Non-editing content remains draggable in the same component.
    pointer('pointerdown', 100, 200, { composedPath: () => [node('span'), viewport] })
    pointer('pointermove', 100, 100)
    pointer('pointerup', 100, 100)
    assert.equal(state.navigations.length, 1)
  } finally { swipe.destroy() }
  pointer('pointerdown', 100, 200)
  pointer('pointermove', 100, 100)
  pointer('pointerup', 100, 100)
  assert.equal(state.navigations.length, 1, 'destroy aborts viewport and window listeners')
})

for (const loop of [false, true]) {
  test(`parallax follows the active axis ${loop ? 'through loop slots' : 'in finite layouts'} without reading layout`, () => {
    const { context, viewport, frames } = fixture({ loop, count: 3 })
    const layers = Array.from({ length: 3 }, () => {
      const layer = node()
      layer.className = 'carousel__parallax__layer'
      return layer
    })
    const visual = layers.map((layer, index) => {
      const slide = node()
      const wrapper = node()
      wrapper.className = 'carousel__parallax'
      wrapper.appendChild(layer)
      slide.appendChild(wrapper)
      slide.ownerDocument = viewport.ownerDocument
      slide.style.transform = `translate3d(0, ${index * 100}px, 0)`
      slide.getBoundingClientRect = () => assert.fail('parallax should not force layout')
      return slide
    })
    context.getVisualElements = () => visual
    context.getRenderState = () => ({ orientation: context.options.orientation, reducedMotion: false,
      slides: visual.map((element, index) => ({ element, index, isCopy: false, progress: index })),
    })
    const parallax = createParallax({ factor: 0.2 })
    parallax.install(context)
    try {
      assert.equal(layers[0].style.transform, 'translateY(0%)')
      assert.ok(Math.abs(parseFloat(layers[1].style.transform.slice(11)) + 20) < 1e-10)
      context.options.orientation = 'horizontal'
      visual.forEach((slide, index) => { slide.style.transform = `translate3d(${index * 100}px, 0, 0)` })
      context.emit('resize')
      assert.equal(layers[0].style.transform, 'translateX(0%)')
      assert.ok(Math.abs(parseFloat(layers[2].style.transform.slice(11)) + 40) < 1e-10)
      context.emit('transition:start')
      assert.equal(frames.size, 0, 'only the core owns animation scheduling')
      context.emit('resize')
      assert.equal(frames.size, 0)
    } finally { parallax.destroy() }
    assert.equal(frames.size, 0)
  })
}

test('arrows mark only default icons for orientation-specific CSS', () => {
  const { context, viewport } = fixture()
  const arrows = createArrows({ prevHTML: '<span>Custom</span>' })
  arrows.install(context)
  try {
    assert.equal(viewport.children[0].className.includes('carousel__arrow--default-icon'), false)
    assert.equal(viewport.children[1].className.includes('carousel__arrow--default-icon'), true)
  } finally { arrows.destroy() }
})

test('nested carousels own navigation keys and pointer gestures even when their axes differ', () => {
  const { context, viewport, state, pointer } = fixture()
  const nested = node()
  nested.className = 'carousel'
  const target = node('button')
  const path = () => [target, nested, viewport]
  const keyboard = createKeyboard()
  const swipe = createSwipe()
  keyboard.install(context)
  swipe.install(context)
  try {
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      assert.equal(emit(viewport, 'keydown', { key, composedPath: path }).defaultPrevented, false)
    }
    pointer('pointerdown', 100, 200, { composedPath: path })
    pointer('pointermove', 100, 50)
    pointer('pointerup', 100, 50)
    assert.deepEqual(state.navigations, [])
    assert.deepEqual(state.moves, [])
    assert.equal(state.stops, 0, 'outer carousel must not cancel its own transition for an inner drag')
  } finally { keyboard.destroy(); swipe.destroy() }
})

test('parallax wraps its own slide and never adopts or tears down a nested carousel layer', () => {
  const { context, viewport } = fixture({ count: 1 })
  const create = className => {
    const element = viewport.ownerDocument.createElement('div')
    element.className = className
    return element
  }
  const outerSlide = create('carousel__slide')
  const innerRoot = create('carousel')
  const innerWrapper = create('carousel__parallax')
  const innerLayer = create('carousel__parallax__layer')
  const content = create('application-content')
  innerLayer.style.transform = 'translateX(12%)'
  innerLayer.appendChild(content)
  innerWrapper.appendChild(innerLayer)
  innerRoot.appendChild(innerWrapper)
  outerSlide.appendChild(innerRoot)
  context.getVisualElements = () => [outerSlide]
  context.getRenderState = () => ({ orientation: context.options.orientation, reducedMotion: false,
    slides: [{ element: outerSlide, index: 0, isCopy: false, progress: 0 }],
  })
  const parallax = createParallax()
  parallax.install(context)
  try {
    assert.equal(outerSlide.firstChild.className, 'carousel__parallax')
    assert.notEqual(outerSlide.firstChild, innerWrapper)
    assert.equal(innerLayer.style.transform, 'translateX(12%)')
    context.emit('resize')
    assert.equal(outerSlide.children.length, 1)
  } finally { parallax.destroy() }
  assert.equal(outerSlide.firstChild, innerRoot)
  assert.equal(innerRoot.firstChild, innerWrapper)
  assert.equal(innerWrapper.firstChild, innerLayer)
  assert.equal(innerLayer.firstChild, content)
  assert.equal(innerLayer.style.transform, 'translateX(12%)')
})

test('parallax finds framework-replaced layers and ignores a stale cached class or parent', () => {
  const { context, viewport } = fixture({ count: 1 })
  const create = className => {
    const element = viewport.ownerDocument.createElement('div')
    element.className = className
    return element
  }
  const slide = create('carousel__slide')
  slide.appendChild(create('application-content'))
  let progress = 1
  context.getRenderState = () => ({ orientation: 'horizontal', reducedMotion: false,
    slides: [{ element: slide, index: 0, isCopy: false, progress }],
  })
  const parallax = createParallax()
  parallax.install(context)
  try {
    let wrapper = slide.firstChild
    const first = wrapper.firstChild
    assert.equal(first.style.transform, 'translateX(-20%)')
    context.emit('resize')
    assert.equal(wrapper.firstChild, first, 'stable frames retain their native layer')

    first.remove()
    const second = create('carousel__parallax__layer')
    wrapper.appendChild(second)
    progress = 2
    context.emit('resize')
    assert.equal(second.style.transform, 'translateX(-40%)')
    assert.equal(first.style.transform, 'translateX(-20%)', 'detached layers receive no stale writes')

    wrapper.remove()
    wrapper = create('carousel__parallax')
    const third = create('carousel__parallax__layer')
    wrapper.appendChild(third)
    slide.appendChild(wrapper)
    progress = -1
    context.emit('resize')
    assert.equal(third.style.transform, 'translateX(20%)')

    third.className = 'application-layer'
    const fourth = create('carousel__parallax__layer')
    wrapper.appendChild(fourth)
    context.emit('resize')
    assert.equal(fourth.style.transform, 'translateX(20%)')

    wrapper.className = 'application-wrapper'
    const replacement = create('carousel__parallax')
    const fifth = create('carousel__parallax__layer')
    replacement.appendChild(fifth)
    slide.appendChild(replacement)
    progress = 0
    context.emit('resize')
    assert.equal(fifth.style.transform, 'translateX(0%)')
    assert.equal(fourth.style.transform, 'translateX(20%)', 'renamed wrappers are no longer render targets')
  } finally { parallax.destroy() }
})

test('swipe abandons an interrupted drag and accepts the next pointer after focus loss', () => {
  for (const reason of ['blur', 'hidden']) {
    const { context, viewport, state, pointer, eventWindow } = fixture()
    const document = Object.assign(new EventTarget(), viewport.ownerDocument)
    viewport.ownerDocument = document
    const swipe = createSwipe()
    swipe.install(context)
    try {
      pointer('pointerdown', 200, 250)
      pointer('pointermove', 200, 140)
      if (reason === 'blur') eventWindow.dispatchEvent(new Event('blur'))
      else {
        document.hidden = true
        document.dispatchEvent(new Event('visibilitychange'))
        document.hidden = false
        document.dispatchEvent(new Event('visibilitychange'))
      }
      pointer('pointerup', 200, 140)
      assert.deepEqual(state.navigations, [])
      assert.deepEqual(state.snaps, [0])
      assert.deepEqual(state.releases, [7])
      pointer('pointerdown', 200, 250, { pointerId: 8 })
      pointer('pointermove', 200, 140, { pointerId: 8 })
      pointer('pointerup', 200, 140, { pointerId: 8 })
      assert.equal(state.navigations.length, 1)
    } finally { swipe.destroy() }
  }
})

test('swipe does not start after a slide has cancelled the pointer gesture', () => {
  const { context, viewport, state, pointer } = fixture()
  viewport.addEventListener('pointerdown', event => event.preventDefault(), { once: true })
  const swipe = createSwipe()
  swipe.install(context)
  try {
    pointer('pointerdown', 100, 200)
    pointer('pointermove', 100, 50)
    pointer('pointerup', 100, 50)
    assert.equal(state.stops, 0)
    assert.deepEqual(state.navigations, [])
    pointer('pointerdown', 100, 200)
    pointer('pointermove', 100, 50)
    pointer('pointerup', 100, 50)
    assert.equal(state.navigations.length, 1)
  } finally { swipe.destroy() }
})

test('native media controls and custom value widgets keep their drags inside slides', () => {
  const { context, viewport, state, pointer } = fixture()
  const swipe = createSwipe()
  swipe.install(context)
  try {
    for (const tag of ['video', 'audio', 'div']) {
      const control = node(tag)
      if (tag === 'div') control.setAttribute('role', 'slider')
      else control.controls = true
      pointer('pointerdown', 100, 200, { composedPath: () => [node('span'), control, viewport] })
      pointer('pointermove', 100, 50)
      pointer('pointerup', 100, 50)
      assert.deepEqual(state.navigations, [], tag)
    }
    const video = node('video')
    pointer('pointerdown', 100, 200, { composedPath: () => [video, viewport] })
    pointer('pointermove', 100, 50)
    pointer('pointerup', 100, 50)
    assert.equal(state.navigations.length, 1)
  } finally { swipe.destroy() }
})

test('embedded ARIA widgets keep navigation keys on nested elements', () => {
  const { context, viewport, state } = fixture()
  const keyboard = createKeyboard()
  keyboard.install(context)
  try {
    for (const role of ['slider', 'spinbutton', 'tab', 'tablist', 'radio', 'radiogroup']) {
      const field = node()
      field.setAttribute('role', role)
      for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown']) {
        const event = emit(viewport, 'keydown', { key, composedPath: () => [node('span'), field, viewport] })
        assert.equal(event.defaultPrevented, false, role + ' ' + key)
      }
    }
    assert.deepEqual(state.navigations, [])
  } finally { keyboard.destroy() }
})

test('swipe cancels a mouse or pen drag when pointermove reveals a missed primary release', () => {
  for (const pointerType of ['mouse', 'pen']) for (const buttons of [0, 2]) {
    const { context, pointer, state } = fixture()
    const swipe = createSwipe({ mouse: true })
    const primary = { pointerType, buttons: 1 }
    swipe.install(context)
    try {
      pointer('pointerdown', 80, 200, primary)
      if (buttons) pointer('pointermove', 80, 180, { ...primary, buttons: 3 })
      const before = state.moves.length
      const hover = pointer('pointermove', 80, 80, { ...primary, buttons })
      assert.equal(hover.defaultPrevented, false)
      assert.equal(state.moves.length, before)
      assert.deepEqual(state.snaps, [0])
      pointer('pointerup', 80, 80, { ...primary, buttons: 0 })
      assert.deepEqual(state.navigations, [])
      pointer('pointerdown', 80, 200, primary)
      pointer('pointermove', 80, 70, primary)
      pointer('pointerup', 80, 70, { ...primary, buttons: 0 })
      assert.equal(state.navigations.length, 1)
    } finally { swipe.destroy() }
  }
})

test('parallax retires a superseded frame but finishes wrapping its retained sibling content', () => {
  for (const orientation of ['horizontal', 'vertical']) {
    const { context, viewport } = fixture({ orientation, count: 3 })
    const document = viewport.ownerDocument
    const slides = Array.from({ length: 3 }, () => document.createElement('div'))
    const children = slides.map(slide => ['article', 'input', 'span'].map(tag => {
      const child = document.createElement(tag)
      slide.appendChild(child)
      return child
    }))
    const makeFrame = index => ({
      orientation, reducedMotion: false,
      slides: slides.map((element, i) => ({ element, index: i, progress: i - index })),
    })
    let frame = makeFrame(0)
    context.getRenderState = () => frame
    const createElement = document.createElement
    let reentered = 0
    document.createElement = tag => {
      const element = createElement(tag)
      const insert = element.insertBefore.bind(element)
      element.insertBefore = (child, reference) => {
        const result = insert(child, reference)
        if (element.classList.contains('carousel__parallax__layer') &&
          (child === children[0][0] || child === children[0][1])) {
          frame = makeFrame(++reentered)
          context.emit('resize')
        }
        return result
      }
      return element
    }
    const parallax = createParallax({ factor: .2 })
    parallax.install(context)
    try {
      assert.equal(reentered, 2)
      const axis = orientation === 'horizontal' ? 'X' : 'Y'
      for (const [index, slide] of slides.entries()) {
        const wrapper = slide.firstChild
        const layer = wrapper.firstChild
        assert.equal(slide.children.length, 1)
        assert.deepEqual(layer.children, children[index], 'all original siblings must be wrapped once, in order')
        assert.equal(layer.style.transform, `translate${axis}(${(index - 2) * -.2 * 100}%)`)
      }
    } finally { parallax.destroy() }
    for (const [index, slide] of slides.entries()) assert.deepEqual(slide.children, children[index])
  }
})

test('unclaimed cross-axis gestures and cancellation retain the current non-snapping position', () => {
  for (const phase of ['idle', 'scroll']) {
    for (const reason of ['cross-axis', 'pointercancel', 'blur', 'hidden', 'missed-release']) {
      const { context, viewport, state, pointer, eventWindow } = fixture()
      const document = Object.assign(new EventTarget(), viewport.ownerDocument)
      viewport.ownerDocument = document
      context.getRenderState = () => ({ phase })
      state.position = 37
      const swipe = createSwipe({ mouse: true })
      const mouse = { pointerType: 'mouse', buttons: 1 }
      swipe.install(context)
      try {
        pointer('pointerdown', 200, 250, mouse)
        if (reason === 'cross-axis') {
          assert.equal(pointer('pointermove', 150, 249, mouse).defaultPrevented, false)
        } else if (reason === 'pointercancel') pointer('pointercancel', 200, 250, mouse)
        else if (reason === 'blur') eventWindow.dispatchEvent(new Event('blur'))
        else if (reason === 'hidden') {
          document.hidden = true
          document.dispatchEvent(new Event('visibilitychange'))
        } else pointer('pointermove', 200, 249, { ...mouse, buttons: 0 })
        pointer('pointerup', 200, 250, { ...mouse, buttons: 0 })
        assert.equal(state.position, 37, phase + ' / ' + reason)
        assert.deepEqual(state.moves, [], phase + ' / ' + reason)
        assert.deepEqual(state.snaps, [], phase + ' / ' + reason)
        assert.deepEqual(state.navigations, [], phase + ' / ' + reason)
        assert.deepEqual(state.captures, [], phase + ' / ' + reason)
      } finally { swipe.destroy() }
    }
  }
})

test('interrupted snaps and claimed-axis drags still settle when cancelled', () => {
  for (const phase of ['idle', 'scroll', 'animation', 'drag', undefined]) {
    for (const claimed of [false, true]) {
      const { context, state, pointer } = fixture()
      if (phase !== undefined) context.getRenderState = () => ({ phase })
      const swipe = createSwipe()
      swipe.install(context)
      try {
        pointer('pointerdown', 200, 250)
        if (claimed) pointer('pointermove', 200, 190)
        pointer('pointercancel', 200, 190)
        const shouldSnap = claimed || phase === undefined || phase === 'animation' || phase === 'drag'
        assert.deepEqual(state.snaps, shouldSnap ? [0] : [], phase + ' / ' + claimed)
        assert.deepEqual(state.navigations, [])
      } finally { swipe.destroy() }
    }
  }
})

test('swipe restores touch-action priority and later application writes', () => {
  const { context, viewport } = fixture({ orientation: 'horizontal' })
  const values = new Map()
  viewport.style = {
    getPropertyValue: name => values.get(name)?.value ?? '',
    getPropertyPriority: name => values.get(name)?.priority ?? '',
    setProperty(name, value, priority = '') { if (value) values.set(name, { value, priority }); else values.delete(name) },
    removeProperty(name) { values.delete(name) },
    get touchAction() { return this.getPropertyValue('touch-action') },
    set touchAction(value) { this.setProperty('touch-action', value) },
  }
  const read = () => [viewport.style.getPropertyValue('touch-action'), viewport.style.getPropertyPriority('touch-action')]
  const swipe = createSwipe()
  viewport.style.setProperty('touch-action', 'manipulation', 'important')
  viewport.style.setProperty('background-color', 'red')
  swipe.install(context)
  assert.deepEqual(read(), ['pan-y pinch-zoom', 'important'])
  swipe.destroy()
  assert.deepEqual(read(), ['manipulation', 'important'])

  swipe.install(context)
  viewport.style.setProperty('touch-action', 'pan-x', 'important')
  swipe.destroy()
  assert.deepEqual(read(), ['pan-x', 'important'], 'later host write wins without another orientation update')

  swipe.install(context)
  viewport.style.setProperty('touch-action', 'none', 'important')
  context.options.orientation = 'vertical'
  context.emit('resize')
  assert.deepEqual(read(), ['pan-x pinch-zoom', 'important'])
  swipe.destroy()
  assert.deepEqual(read(), ['none', 'important'], 'orientation update captures the latest host baseline')

  viewport.style.removeProperty('touch-action')
  swipe.install(context)
  assert.deepEqual(read(), ['pan-x pinch-zoom', ''])
  swipe.destroy()
  assert.deepEqual(read(), ['', ''])
  assert.equal(viewport.style.getPropertyValue('background-color'), 'red', 'unrelated style is never touched')
})

test('keyboard leaves actual scrollable descendants in charge of same-axis arrows', () => {
  const { context, viewport, eventWindow, state } = fixture({ orientation: 'vertical' })
  eventWindow.getComputedStyle = element => element.style
  const scroll = (x, y, overflowX = 'auto', overflowY = 'auto') => Object.assign(node(), {
    ownerDocument: viewport.ownerDocument,
    scrollWidth: x ? 300 : 100, clientWidth: 100,
    scrollHeight: y ? 300 : 100, clientHeight: 100,
    style: { overflowX, overflowY },
  })
  const vertical = scroll(false, true), horizontal = scroll(true, false)
  const hidden = scroll(true, true, 'hidden', 'hidden'), empty = scroll(false, false)
  const child = node('button')
  const keyboard = createKeyboard()
  keyboard.install(context)
  try {
    const press = (key, path) => emit(viewport, 'keydown', { key, composedPath: () => path }).defaultPrevented
    assert.equal(press('ArrowDown', [vertical, viewport]), false)
    assert.equal(press('ArrowUp', [child, vertical, viewport]), false)
    assert.equal(press('ArrowRight', [vertical, viewport]), false)
    assert.deepEqual(state.navigations, [])
    assert.equal(press('ArrowDown', [horizontal, viewport]), true)
    assert.equal(press('ArrowDown', [hidden, viewport]), true)
    assert.equal(press('ArrowDown', [empty, viewport]), true)
    assert.equal(press('Home', [vertical, viewport]), true)
    assert.equal(press('End', [vertical, viewport]), true)
    context.options.orientation = 'horizontal'
    assert.equal(press('ArrowRight', [horizontal, viewport]), false)
    assert.equal(press('ArrowLeft', [child, horizontal, viewport]), false)
    assert.equal(press('ArrowRight', [vertical, viewport]), true)
    Object.assign(viewport, { scrollWidth: 400, clientWidth: 100 }); viewport.style.overflowX = 'auto'
    assert.equal(press('ArrowRight', [viewport]), true, 'carousel root still owns navigation')
    assert.deepEqual(state.navigations, ['next', 'next', 'next', 0, 4, 'next', 'next'])
  } finally { keyboard.destroy() }
})

test('document keyboard does not give page-body overflow a carousel-local scroll exemption', () => {
  const { context, viewport, eventWindow, state } = fixture({ orientation: 'horizontal' })
  const body = Object.assign(node('body'), { scrollWidth: 900, clientWidth: 300, style: { overflowX: 'auto' } })
  const document = Object.assign(new EventTarget(), { body, activeElement: body, defaultView: eventWindow })
  body.ownerDocument = viewport.ownerDocument = document
  eventWindow.getComputedStyle = element => element.style
  const keyboard = createKeyboard({ scope: 'document' })
  keyboard.install(context)
  try {
    assert.equal(emit(document, 'keydown', { key: 'ArrowRight', composedPath: () => [body, document, eventWindow] }).defaultPrevented, true)
    assert.deepEqual(state.navigations, ['next'])
  } finally { keyboard.destroy() }
})

test('arrows own their captured custom markup across independent installations', () => {
  const options = { prevHTML: '<span>First previous</span>', hideOnEdge: false }
  const first = createArrows(options)
  Object.assign(options, { prevHTML: '', nextHTML: '<span>Second next</span>', hideOnEdge: true })
  const second = createArrows(options)
  const a = fixture(), b = fixture()
  first.install(a.context)
  second.install(b.context)
  const read = ({ viewport }) => viewport.children.map(button => ({
    html: button.innerHTML,
    icon: button.classList.contains('carousel__arrow--default-icon'),
    display: button.style.display,
  }))
  const expectedFirst = [
    { html: '<span>First previous</span>', icon: false, display: '' },
    { html: undefined, icon: true, display: '' },
  ]
  try {
    assert.deepEqual(read(a), expectedFirst)
    assert.deepEqual(read(b), [
      { html: '', icon: false, display: 'none' },
      { html: '<span>Second next</span>', icon: false, display: '' },
    ])
    first.destroy()
    assert.equal(a.viewport.children.length, 0)
    first.install(a.context)
    assert.deepEqual(read(a), expectedFirst)
  } finally { first.destroy(); second.destroy() }
})

test('arrows read optional markup accessors once and reject initially invalid markup', () => {
  const reads = { prevHTML: 0, nextHTML: 0 }
  const arrows = createArrows(Object.create({
    get prevHTML() { if (++reads.prevHTML > 1) throw new Error('ordinary repeated markup read'); return '<span>Previous</span>' },
    get nextHTML() { if (++reads.nextHTML > 1) throw new Error('ordinary repeated markup read'); return undefined },
  }))
  const { context, viewport } = fixture()
  try {
    arrows.install(context)
    assert.equal(viewport.children[0].innerHTML, '<span>Previous</span>')
    assert.equal(viewport.children[1].classList.contains('carousel__arrow--default-icon'), true)
    arrows.destroy()
    arrows.install(context)
    assert.deepEqual(reads, { prevHTML: 1, nextHTML: 1 })
  } finally { arrows.destroy() }
  for (const field of ['prevHTML', 'nextHTML']) {
    let count = 0
    assert.throws(() => createArrows({ get [field]() { return ++count === 1 ? null : '<span>Later</span>' } }), TypeError)
    assert.equal(count, 1)
  }
})
