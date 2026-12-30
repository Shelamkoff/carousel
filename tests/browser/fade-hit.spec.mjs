import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  await page.route('**/__fade_hit__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <link rel="stylesheet" href="/styles/carousel.css">
    <style>body{margin:0}.fade-hit-button{display:block;width:100%;height:100px;border:0}</style>
    <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>` }))
  await page.goto('/__fade_hit__')
})

async function mount(page, entry, { orientation = 'horizontal', loop = false, direction = 1, duration = 1000 } = {}) {
  await page.evaluate(async ({ entry, orientation, loop, direction, duration }) => {
    window.fadeHit?.carousel.destroy()
    window.fadeHit?.host.remove()
    const { Carousel } = await import(entry)
    const host = document.createElement('div')
    host.style.width = '320px'
    document.body.append(host)
    const clicks = []
    const buttons = Array.from({ length: 2 }, (_, index) => {
      const button = document.createElement('button')
      button.className = 'fade-hit-button'
      button.dataset.card = String(index)
      button.textContent = 'Slide ' + index
      button.style.background = index === 0 ? 'red' : 'blue'
      button.addEventListener('click', event => clicks.push([index, event.isTrusted]))
      return button
    })
    const from = direction > 0 ? 0 : 1
    const to = 1 - from
    const carousel = new Carousel(host, buttons.map(button => ({ content: () => button })), {
      orientation, loop, viewportHeight: 100, transition: 'fade', transitionDuration: duration, startIndex: from,
    })
    const slides = carousel.getSlideElements()
    slides[to].style.setProperty('pointer-events', 'auto', 'important')
    const fixture = window.fadeHit = { host, carousel, from, to, slides, buttons, clicks, finals: [], events: [] }
    carousel.on('render', state => {
      if (state.phase !== 'animation' || state.transitionProgress !== 1) return
      const { x, y } = fixture.point
      fixture.finals.push({ hit: document.elementFromPoint(x, y)?.dataset.card,
        opacity: slides.map(slide => getComputedStyle(slide).opacity),
        pointer: slides.map(slide => getComputedStyle(slide).pointerEvents) })
    })
    carousel.on('transition:end', ({ index }) => fixture.events.push(['end', index]))
    carousel.on('slide:change', ({ prevIndex, index }) => fixture.events.push(['change', prevIndex, index]))
  }, { entry, orientation, loop, direction, duration })
  await page.clock.runFor(64)
  return page.evaluate(() => {
    const rect = fadeHit.host.querySelector('.carousel__viewport').getBoundingClientRect()
    return fadeHit.point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
}

function read(page) {
  return page.evaluate(() => {
    const f = fadeHit, { x, y } = f.point
    return { hit: document.elementFromPoint(x, y)?.dataset.card, phase: f.carousel.getRenderState().phase,
      progress: f.carousel.getRenderState().transitionProgress, index: f.carousel.getIndex(),
      pointer: f.slides.map(slide => [slide.style.pointerEvents, slide.style.getPropertyPriority('pointer-events')]),
      opacity: f.slides.map(slide => getComputedStyle(slide).opacity),
      focused: f.buttons.indexOf(document.activeElement), clicks: [...f.clicks], finals: [...f.finals], events: [...f.events] }
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const orientation of ['horizontal', 'vertical']) {
    test(`fade endpoint hit ownership follows painted slide (${entry}, ${orientation})`, async ({ page }) => {
      for (const loop of [false, true]) for (const direction of [1, -1]) {
        const { x, y } = await mount(page, entry, { orientation, loop, direction })
        const from = direction > 0 ? 0 : 1, to = 1 - from
        const basePointer = from === 0 ? [['', ''], ['auto', 'important']] : [['auto', 'important'], ['', '']]
        const startingPointer = [...basePointer]
        startingPointer[to] = ['none', '']
        await page.mouse.click(x, y)
        expect(await read(page)).toMatchObject({ hit: String(from), index: from, focused: from, clicks: [[from, true]] })
        await page.evaluate(direction => direction > 0 ? fadeHit.carousel.next() : fadeHit.carousel.prev(), direction)
        expect(await read(page)).toMatchObject({ phase: 'animation', progress: 0, index: to,
          hit: String(from), pointer: startingPointer,
          opacity: from === 0 ? ['1', '0'] : ['0', '1'], focused: from })
        // Real trusted click while the animation clock is still exactly zero.
        await page.mouse.click(x, y)
        expect((await read(page)).clicks).toEqual([[from, true], [from, true]])
        await page.clock.runFor(180)
        const mixed = await read(page)
        expect(mixed.progress).toBeGreaterThan(0)
        expect(mixed.progress).toBeLessThan(1)
        expect(mixed.opacity.every(value => Number(value) > 0)).toBe(true)
        expect(mixed.pointer).toEqual(basePointer)
        expect(mixed.focused).toBe(from)
        await page.clock.runFor(1100)
        const complete = await read(page)
        expect(complete).toMatchObject({ phase: 'idle', index: to, hit: String(to), pointer: basePointer,
          events: [['end', to], ['change', from, to]],
          finals: [{ hit: String(to), opacity: from === 0 ? ['0', '1'] : ['1', '0'],
            pointer: from === 0 ? ['none', 'auto'] : ['auto', 'none'] }] })
        await page.mouse.click(x, y)
        expect((await read(page)).clicks).toEqual([[from, true], [from, true], [to, true]])
      }
    })
  }

  test(`fade releases endpoint pointer styles for interruption and immediate navigation (${entry})`, async ({ page }) => {
    await mount(page, entry)
    await page.evaluate(() => fadeHit.carousel.next())
    expect((await read(page)).pointer).toEqual([['', ''], ['none', '']])
    await page.evaluate(() => fadeHit.carousel.update({ gap: 8 }))
    expect((await read(page)).pointer).toEqual([['', ''], ['auto', 'important']])
    expect((await read(page)).phase).toBe('idle')

    await mount(page, entry)
    await page.evaluate(() => {
      fadeHit.carousel.next()
      // Preserve a newer authored value when the temporarily owned layer retires.
      fadeHit.slides[1].style.setProperty('pointer-events', 'none', 'important')
      fadeHit.carousel.update({ gap: 8 })
    })
    expect((await read(page)).pointer).toEqual([['', ''], ['none', 'important']])

    const { x, y } = await mount(page, entry, { duration: 0 })
    await page.evaluate(() => fadeHit.carousel.next())
    expect(await read(page)).toMatchObject({ hit: '1', index: 1, phase: 'idle', pointer: [['', ''], ['auto', 'important']] })
    await page.mouse.click(x, y)
    expect((await read(page)).clicks).toEqual([[1, true]])
    await mount(page, entry)
    await page.evaluate(() => {
      // Explicitly overridden descendants remain application-owned. A wrapper
      // pointer rule must not rewrite them or make a focused subtree inert.
      fadeHit.buttons[1].style.pointerEvents = 'auto'
      fadeHit.carousel.next()
    })
    expect(await page.evaluate(() => [fadeHit.buttons[1].style.pointerEvents, fadeHit.slides[1].inert])).toEqual(['auto', false])
    await page.evaluate(() => fadeHit.carousel.destroy())
    expect(await page.evaluate(() => fadeHit.slides[1].style.pointerEvents)).toBe('auto')
  })
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { window.fadeHit?.carousel.destroy(); window.fadeHit?.host.remove() })
})
