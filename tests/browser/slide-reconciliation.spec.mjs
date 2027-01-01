import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/__slide_reconciliation__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
  }))
  await page.goto('/__slide_reconciliation__')
})

test('inserting a repeated slide preserves each existing input and the selected occurrence', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '400px'
    document.body.append(host)
    const repeated = { content: () => document.createElement('input') }
    const carousel = new Carousel(host, [repeated, repeated], { transitionDuration: 0, startIndex: 1 })
    try {
      const original = carousel.getSlideElements()
      original[0].firstElementChild.value = 'First occurrence'
      original[1].firstElementChild.value = 'Second occurrence'
      carousel.addSlide(repeated, 0)
      return {
        retained: [carousel.getSlideElement(1) === original[0], carousel.getSlideElement(2) === original[1]],
        selected: carousel.getSlideElement() === original[1],
        values: carousel.getSlideElements().map(slide => slide.firstElementChild.value),
      }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({ retained: [true, true], selected: true,
    values: ['', 'First occurrence', 'Second occurrence'] })
})

test('a connected callback that replaces the collection retires newly inserted stale DOM', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '400px'
    document.body.append(host)
    let carousel
    let armed = false
    customElements.define('reconciliation-connected-probe', class extends HTMLElement {
      connectedCallback() {
        if (!armed) return
        armed = false
        carousel.setSlides([{ id: 'latest', content: '<article>Latest collection</article>' }])
      }
    })
    carousel = new Carousel(host, [{ id: 'first', content: 'First' }, { id: 'second', content: 'Second' }],
      { transitionDuration: 0 })
    try {
      armed = true
      carousel.addSlide({ id: 'interrupted', content: '<reconciliation-connected-probe>Stale</reconciliation-connected-probe>' }, 0)
      return {
        ids: carousel.getSlides().map(slide => slide.id),
        children: [...host.querySelector('.carousel__track').children].map(slide => slide.textContent),
        tracked: carousel.getSlideElements().every(slide => slide.isConnected),
      }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({ ids: ['latest'], children: ['Latest collection'], tracked: true })
})

test('a large reverse moves each retained wrapper once and preserves focused native state', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '400px'
    document.body.append(host)
    const count = 128
    const selectedIndex = Math.floor(count / 2)
    const slides = Array.from({ length: count }, (_, id) => ({ id, content: () => document.createElement('input') }))
    const carousel = new Carousel(host, slides, { transitionDuration: 0, startIndex: selectedIndex })
    try {
      const originals = carousel.getSlideElements()
      const track = host.querySelector('.carousel__track')
      const input = originals[selectedIndex].firstElementChild
      input.value = 'Retained user input'
      input.focus()
      input.setSelectionRange(2, 6, 'backward')
      const move = typeof track.moveBefore === 'function' ? 'moveBefore' : 'insertBefore'
      const nativeMove = track[move]
      let moves = 0
      track[move] = function (...args) { moves++; return nativeMove.apply(this, args) }
      const reversed = [...slides].reverse()
      carousel.setSlides(reversed)
      const reverseMoves = moves
      moves = 0
      carousel.setSlides(reversed)
      return { reverseMoves, stableMoves: moves,
        retained: carousel.getSlideElements().every((element, index) => element === originals[count - 1 - index]),
        order: [...track.children].every((element, index) => element === originals[count - 1 - index]),
        selected: carousel.getSlideElement() === originals[selectedIndex],
        focused: document.activeElement === input, value: input.value,
        selection: [input.selectionStart, input.selectionEnd, input.selectionDirection] }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({ reverseMoves: 127, stableMoves: 0, retained: true, order: true,
    selected: true, focused: true, value: 'Retained user input', selection: [2, 6, 'backward'] })
})

test('fallback reorder retains focus and text selection inside a closed shadow tree', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const wrapper = document.body.appendChild(document.createElement('div'))
    const shadow = wrapper.attachShadow({ mode: 'closed' })
    const host = shadow.appendChild(document.createElement('section'))
    host.style.width = '420px'
    const slides = [1, 2, 3].map(id => ({ id, content: () => document.createElement('input') }))
    const carousel = new Carousel(host, slides, { startIndex: 1, transitionDuration: 0 })
    try {
      // Older browsers fall back to insertBefore, which blurs moved fields.
      host.querySelector('.carousel__track').moveBefore = undefined
      const input = carousel.getSlideElement().firstElementChild
      input.value = 'draft'
      input.focus()
      input.setSelectionRange(1, 4, 'backward')
      carousel.setSlides([...slides].reverse())
      return [shadow.activeElement === input, input.selectionStart, input.selectionEnd, input.selectionDirection]
    } finally { carousel.destroy(); wrapper.remove() }
  })
  expect(result).toEqual([true, 1, 4, 'backward'])
})

test('nested ARIA editors keep arrow navigation and swipe gestures', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createKeyboard, createSwipe } = await import('/src/index.js')
    const host = document.body.appendChild(document.createElement('section'))
    host.style.width = '400px'
    const widget = document.createElement('div')
    const field = widget.appendChild(document.createElement('span'))
    field.tabIndex = 0
    const carousel = new Carousel(host, [{ content: () => widget }, { content: 'next' }], {
      plugins: [createKeyboard(), createSwipe()], transitionDuration: 0,
    })
    try {
      const handled = []
      const pointer = (type, x) => new PointerEvent(type, {
        pointerId: 7, isPrimary: true, pointerType: 'touch', clientX: x, bubbles: true, cancelable: true,
      })
      for (const role of ['textbox', 'searchbox', 'combobox', 'listbox', 'searchbox textbox']) {
        widget.setAttribute('role', role)
        field.focus()
        if (!field.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Home', bubbles: true, cancelable: true,
        }))) handled.push(role)
        field.dispatchEvent(pointer('pointerdown', 320))
        window.dispatchEvent(pointer('pointermove', 60))
        window.dispatchEvent(pointer('pointerup', 60))
        if (carousel.getIndex() !== 0) handled.push('swipe ' + role)
      }
      return { handled, index: carousel.getIndex() }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({ handled: [], index: 0 })
})
