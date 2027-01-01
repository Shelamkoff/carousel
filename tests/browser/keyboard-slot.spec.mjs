import { test, expect } from '@playwright/test'

for (const mode of ['open', 'closed']) {
  test(`document keyboard follows a focused control assigned to a slide slot (${mode})`, async ({ page }) => {
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    await page.evaluate(async mode => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const component = document.body.appendChild(document.createElement('div'))
      const shadow = component.attachShadow({ mode })
      const host = shadow.appendChild(document.createElement('section'))
      host.style.width = '500px'
      const slot = document.createElement('slot')
      slot.name = 'slide'
      const outside = shadow.appendChild(document.createElement('slot'))
      outside.name = 'outside'
      for (const [id, tag, name] of [
        ['outside', 'button', 'outside'], ['editor', 'input', 'slide'], ['control', 'button', 'slide'],
      ]) {
        const element = component.appendChild(document.createElement(tag))
        element.id = id
        element.slot = name
      }
      window.slotCarousel = new Carousel(host, [{ content: () => slot }, { content: 'Next' }], {
        transitionDuration: 0, plugins: [createKeyboard({ scope: 'document' })],
      })
    }, mode)
    const index = () => page.evaluate(() => window.slotCarousel.getIndex())
    await page.locator('#outside').press('ArrowRight')
    expect(await index()).toBe(0)
    await page.locator('#editor').fill('abc')
    await page.locator('#editor').press('Home')
    await page.locator('#editor').press('ArrowRight')
    expect(await page.locator('#editor').evaluate(el => el.selectionStart)).toBe(1)
    expect(await index()).toBe(0)
    await page.locator('#control').press('ArrowRight')
    expect(await index()).toBe(1)
    await page.evaluate(() => window.slotCarousel.destroy())
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) for (const scope of ['container', 'document']) for (const orientation of ['horizontal', 'vertical']) {
  test(`keyboard scroll ownership stays inside actual scrollable slide descendants (${entry}, ${scope}, ${orientation})`, async ({ page }) => {
    await page.route('**/__keyboard_scroll__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script><link rel="stylesheet" href="/styles/carousel.css">` }))
    await page.goto('/__keyboard_scroll__')
    const axis = orientation === 'horizontal' ? 'x' : 'y'
    for (const direction of ['ltr', 'rtl']) {
      await page.evaluate(async ({ entry, scope, orientation, axis, direction }) => {
        const { Carousel, createKeyboard } = await import(entry)
        const host = document.body.appendChild(document.createElement('main')); host.style.width = '400px'
        const card = document.createElement('article')
        const tree = direction === 'rtl' ? card.attachShadow({ mode: 'open' }) : card
        function panel(mode) {
          const box = document.createElement('div'); box.tabIndex = 0; box.dir = direction
          const overflow = mode === 'hidden' ? 'hidden' : 'auto'
          box.style.cssText = `width:120px;height:60px;overflow-x:${axis === 'x' ? overflow : 'hidden'};overflow-y:${axis === 'y' ? overflow : 'hidden'};scroll-behavior:auto`
          const child = document.createElement('div'); child.style.cssText = `width:${mode !== 'empty' && axis === 'x' ? 800 : 90}px;height:${mode !== 'empty' && axis === 'y' ? 800 : 40}px`
          box.append(child); tree.append(box); return box
        }
        const scroll = panel('scroll'), hidden = panel('hidden'), empty = panel('empty')
        const nested = scroll.firstChild.appendChild(document.createElement('button')); nested.textContent = 'Nested'
        const ordinary = tree.appendChild(document.createElement('button')); ordinary.textContent = 'Ordinary'
        const carousel = new Carousel(host, [{ content: 'first' }, { content: () => card }, { content: 'last' }], {
          startIndex: 1, orientation, viewportHeight: 240, transitionDuration: 0, plugins: [createKeyboard({ scope })],
        })
        const events = [], record = e => events.push({ key: e.key, trusted: e.isTrusted, prevented: e.defaultPrevented })
        document.addEventListener('keydown', record)
        scroll.focus({ preventScroll: true })
        window.keyboardScroll = { carousel, host, scroll, hidden, empty, nested, ordinary, events, record }
      }, { entry, scope, orientation, axis, direction })
      const label = JSON.stringify({ entry, scope, orientation, direction })
      const key = axis === 'y' ? 'ArrowDown' : direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
      const reverse = axis === 'y' ? 'ArrowUp' : direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
      const other = axis === 'y' ? 'ArrowRight' : 'ArrowDown'
      const target = key === 'ArrowLeft' ? 0 : 2
      const read = () => page.evaluate(axis => {
        const { carousel, scroll, events } = window.keyboardScroll
        return { index: carousel.getIndex(), scroll: axis === 'x' ? scroll.scrollLeft : scroll.scrollTop,
          last: events.at(-1), focused: scroll.getRootNode().activeElement === scroll }
      }, axis)
      const press = async (key, prevented, index) => {
        await page.keyboard.press(key); const state = await read()
        expect(state.last, label).toEqual({ key, prevented, trusted: true }); expect(state.index, label).toBe(index)
      }
      try {
        expect((await read()).focused, label).toBe(true)
        await press(key, false, 1)
        await page.waitForFunction(axis => Math.abs(window.keyboardScroll.scroll[axis === 'x' ? 'scrollLeft' : 'scrollTop']) > 0, axis)
        expect(axis === 'x' && direction === 'rtl' ? (await read()).scroll < 0 : (await read()).scroll > 0, label).toBe(true)
        await page.evaluate(({ axis, direction }) => {
          const { scroll, nested } = window.keyboardScroll
          nested.focus({ preventScroll: true })
          scroll.scrollTo({ left: axis === 'x' ? (direction === 'rtl' ? -1 : 1) * scroll.scrollWidth : 0,
            top: axis === 'y' ? scroll.scrollHeight : 0, behavior: 'instant' })
        }, { axis, direction })
        await press(key, false, 1); await press(reverse, false, 1); await press(other, false, 1)
        for (const control of ['hidden', 'empty', 'ordinary']) {
          await page.evaluate(control => { const f = window.keyboardScroll; f.carousel.goTo(1); f[control].focus({ preventScroll: true }) }, control)
          await press(key, true, target)
        }
        await page.evaluate(() => { const f = window.keyboardScroll; f.carousel.goTo(1); f.scroll.focus({ preventScroll: true }) })
        await press('Home', true, 0)
        await page.evaluate(() => { const f = window.keyboardScroll; f.carousel.goTo(1); f.scroll.focus({ preventScroll: true }) })
        await press('End', true, 2)
      } finally { await page.evaluate(() => { const f = window.keyboardScroll; document.removeEventListener('keydown', f.record); f.carousel.destroy(); f.host.remove(); delete window.keyboardScroll }) }
    }
  })
}
