import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  await page.route('**/__surface_hit__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <link rel="stylesheet" href="/styles/carousel.css"><style>body{margin:0}</style>
    <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>` }))
  await page.goto('/__surface_hit__')
})

async function mount(page, entry, { orientation = 'horizontal', mode = 'explicit', commitAt = 1, swipe = false } = {}) {
  await page.evaluate(async ({ entry, orientation, mode, commitAt, swipe }) => {
    window.surfaceHit?.carousel.destroy(); window.surfaceHit?.host.remove()
    const { Carousel, createSurfaceCrossfade, createSurfacePageTurn, createArrows, createSwipe } = await import(entry)
    const host = document.body.appendChild(document.createElement('main')); host.style.width = '320px'
    const buttons = [], clicks = []
    const contents = Array.from({ length: 3 }, (_, index) => {
      const article = document.createElement('article'); article.style.height = '160px'
      const button = document.createElement('button'); button.textContent = `Card ${index}`
      button.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#c9d'
      if (mode !== 'inherited') button.style.setProperty('pointer-events', 'auto', 'important')
      buttons.push(button); button.addEventListener('click', event => clicks.push([index, event.isTrusted]))
      const owner = mode === 'open' || mode === 'closed' ? article.attachShadow({ mode }) : article
      owner.append(button)
      return article
    })
    const transition = orientation === 'horizontal' ? createSurfaceCrossfade({ commitAt }) : createSurfacePageTurn({ commitAt })
    const carousel = new Carousel(host, contents.map(content => ({ content: () => content })), {
      orientation, viewportHeight: 160, transition, transitionDuration: 1000,
      plugins: [createArrows({ hideOnEdge: false }), ...(swipe ? [createSwipe({ mouse: true })] : [])],
    })
    const viewport = host.querySelector('.carousel__viewport'), track = host.querySelector('.carousel__track')
    window.surfaceHit = { host, carousel, viewport, track, buttons, clicks, mode }
  }, { entry, orientation, mode, commitAt, swipe })
  await page.clock.runFor(64)
  return page.evaluate(() => {
    const fixture = window.surfaceHit
    const r = fixture.viewport.getBoundingClientRect()
    fixture.point = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    fixture.buttons[0].focus({ preventScroll: true })
    fixture.carousel.next()
    return fixture.point
  })
}

const read = page => page.evaluate(() => {
  const f = window.surfaceHit, { x, y } = f.point
  const hit = document.elementFromPoint(x, y), arrow = f.viewport.querySelector('.carousel__arrow--next')
  const bounds = arrow.getBoundingClientRect()
  const overlay = f.viewport.querySelector('.carousel__transition--surfaces')
  return { phase: f.carousel.getRenderState().phase, index: f.carousel.getIndex(), clicks: [...f.clicks],
    pointer: f.track.style.pointerEvents, opacity: f.track.style.opacity, liveHit: f.track.contains(hit),
    focused: f.buttons.findIndex(button => button.getRootNode().activeElement === button),
    liveInert: f.carousel.getSlideElements().some(slide => slide.inert),
    authorPointers: f.buttons.map(button => [button.style.pointerEvents, button.style.getPropertyPriority('pointer-events')]),
    overlayInert: overlay?.inert ?? null, overlays: f.viewport.querySelectorAll('.carousel__transition').length,
    extraChildren: [...f.viewport.children].filter(element => element !== f.track && !element.classList.contains('carousel__arrow')).length,
    arrowHit: arrow.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)) }
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const orientation of ['horizontal', 'vertical']) {
    test(`surface snapshots cannot activate invisible live slide controls (${entry}, ${orientation})`, async ({ page }) => {
      for (const mode of ['inherited', 'explicit', 'open', 'closed']) {
        const commitAt = mode === 'explicit' || mode === 'closed' ? 0 : 1
        const point = await mount(page, entry, { orientation, mode, commitAt })
        const authorPointers = Array(3).fill(mode === 'inherited' ? ['', ''] : ['auto', 'important'])
        expect(await read(page)).toMatchObject({ phase: 'animation', index: commitAt === 0 ? 1 : 0,
          liveHit: false, pointer: 'none', opacity: '0', overlayInert: true, overlays: 1,
          focused: 0, liveInert: false, authorPointers, arrowHit: true })
        // Real pointer input at exactly the viewport centre cannot activate a
        // hidden original whose descendant overrides inherited pointer events.
        await page.mouse.click(point.x, point.y)
        expect((await read(page)).clicks).toEqual([])
        await page.clock.runFor(260)
        await page.mouse.click(point.x, point.y)
        expect((await read(page)).clicks).toEqual([])
        await page.clock.runFor(1100)
        expect(await read(page)).toMatchObject({ phase: 'idle', index: 1, liveHit: true,
          pointer: '', opacity: '', overlayInert: null, overlays: 0, extraChildren: 0, liveInert: false, authorPointers })
        await page.mouse.click(point.x, point.y)
        expect((await read(page)).clicks).toEqual([[1, true]])
      }
    })
  }

  test(`surface hit ownership preserves keyboard focus and permits swipe takeover and cancellation (${entry})`, async ({ page }) => {
    const { x, y } = await mount(page, entry, { swipe: true })
    expect(await read(page)).toMatchObject({ focused: 0, liveInert: false, liveHit: false, arrowHit: true })
    // The originals remain live keyboard targets; only native pointer hits
    // through the decorative surfaces are suppressed during navigation.
    await page.keyboard.press('Enter')
    expect((await read(page)).clicks).toEqual([[0, true]])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 110, y, { steps: 4 })
    expect((await read(page)).phase).toBe('drag')
    await page.mouse.up()
    await page.clock.runFor(1200)
    expect(await read(page)).toMatchObject({ phase: 'idle', index: 1, overlays: 0, extraChildren: 0,
      pointer: '', opacity: '', clicks: [[0, true]], authorPointers: Array(3).fill(['auto', 'important']) })

    await mount(page, entry, { mode: 'explicit' })
    await page.evaluate(() => window.surfaceHit.carousel.update({ gap: 7 }))
    expect(await read(page)).toMatchObject({ phase: 'idle', overlays: 0, extraChildren: 0, pointer: '', opacity: '' })
    await page.evaluate(() => {
      const fixture = window.surfaceHit
      fixture.carousel.update({ transition: { kind: 'surfaces', name: 'failure', createSurfaces() { throw new Error('ordinary factory failure') } } })
      fixture.carousel.goTo(2)
    })
    expect(await read(page)).toMatchObject({ phase: 'idle', index: 2, overlays: 0, extraChildren: 0, pointer: '', opacity: '' })
  })
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => { window.surfaceHit?.carousel.destroy(); window.surfaceHit?.host.remove() })
})
