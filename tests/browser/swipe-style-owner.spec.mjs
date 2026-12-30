import { test, expect } from '@playwright/test'

test.use({ hasTouch: true })

test.beforeEach(async ({ page }) => {
  await page.route('**/__swipe_style_owner__', route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><link rel="stylesheet" href="/styles/carousel.css">
    <style>body{margin:0;width:1800px;height:2200px}#host{width:400px;margin:60px 0 0 70px}
      .competing .carousel__viewport{touch-action:none!important}article{height:160px}</style>
    <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script><main id="host"></main>` }))
  await page.goto('/__swipe_style_owner__')
})

async function installFixture(page, entry, mode) {
  await page.evaluate(async ({ entry, mode }) => {
    window.swipeStyle?.carousel.destroy()
    const { Carousel, createSwipe } = await import(entry)
    const host = document.querySelector('#host')
    host.className = ['priority', 'stylesheet'].includes(mode) ? 'competing' : ''
    const carousel = new Carousel(host, [{ content: '<article>A</article>' }, { content: '<article>B</article>' }], { transitionDuration: 0 })
    const viewport = host.querySelector('.carousel__viewport')
    if (!['empty', 'stylesheet'].includes(mode)) viewport.style.setProperty('touch-action', 'manipulation', 'important')
    viewport.style.setProperty('background-color', 'rgb(244, 241, 238)')
    const trusted = []
    viewport.addEventListener('touchstart', event => trusted.push(event.isTrusted))
    const swipe = createSwipe({ mouse: true })
    const read = () => ({ value: viewport.style.getPropertyValue('touch-action'), priority: viewport.style.getPropertyPriority('touch-action'),
      computed: getComputedStyle(viewport).touchAction, unrelated: viewport.style.backgroundColor })
    const before = read()
    carousel.use(swipe)
    window.swipeStyle = { carousel, swipe, viewport, before, read, trusted }
  }, { entry, mode })
}

const read = page => page.evaluate(() => window.swipeStyle.read())

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`swipe retains author declaration priority and native cross-axis touch scrolling (${entry})`, async ({ page }) => {
    await installFixture(page, entry, 'priority')
    const expected = (value, priority, computed = value) => ({ value, priority, computed, unrelated: 'rgb(244, 241, 238)' })
    const viewport = page.locator('.carousel__viewport')
    const cdp = await page.context().newCDPSession(page)
    async function scrollThroughViewport() {
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(80)
      const box = await viewport.boundingBox()
      const x = box.x + box.width / 2, y = box.y + box.height - 10
      const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
      await send('touchStart', [{ x, y, id: 1 }])
      for (let step = 1; step <= 8; step++) {
        await send('touchMove', [{ x, y: y - 15 * step, id: 1 }])
        await page.waitForTimeout(17)
      }
      await send('touchEnd', [])
      await page.waitForTimeout(200)
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(40)
      expect(await page.evaluate(() => window.swipeStyle.carousel.getIndex())).toBe(0)
    }
    try {
      expect(await page.evaluate(() => window.swipeStyle.before)).toEqual(expected('manipulation', 'important'))
      expect(await read(page)).toEqual(expected('pan-y pinch-zoom', 'important'))
      await scrollThroughViewport()
      await page.evaluate(() => window.swipeStyle.carousel.unuse('swipe'))
      expect(await read(page)).toEqual(expected('manipulation', 'important'))
      await scrollThroughViewport()
      expect(await page.evaluate(() => window.swipeStyle.trusted)).toEqual([true, true])
    } finally { await cdp.detach(); await page.evaluate(() => window.swipeStyle.carousel.destroy()) }
  })

  test(`swipe releases the latest author touch-action without disturbing other styles (${entry})`, async ({ page }) => {
    const expected = (value, priority, computed = value || 'auto') => ({ value, priority, computed, unrelated: 'rgb(244, 241, 238)' })
    for (const mode of ['newer', 'resize-newer', 'empty', 'stylesheet']) {
      await installFixture(page, entry, mode)
      try {
        if (mode === 'newer' || mode === 'resize-newer') {
          await page.evaluate(() => window.swipeStyle.viewport.style.setProperty('touch-action', 'pan-x', 'important'))
          expect(await read(page)).toEqual(expected('pan-x', 'important'))
          if (mode === 'resize-newer') {
            await page.evaluate(() => window.swipeStyle.carousel.update({ orientation: 'vertical', viewportHeight: 200 }))
            expect(await read(page)).toEqual(expected('pan-x pinch-zoom', 'important'))
          }
        } else expect(await read(page)).toEqual(expected('pan-y pinch-zoom', '', mode === 'stylesheet' ? 'none' : undefined))
        await page.evaluate(() => window.swipeStyle.carousel.unuse('swipe'))
        const baseline = mode === 'newer' || mode === 'resize-newer' ? expected('pan-x', 'important')
          : expected('', '', mode === 'stylesheet' ? 'none' : undefined)
        expect(await read(page)).toEqual(baseline)
        await page.evaluate(() => {
          const { carousel, swipe } = window.swipeStyle
          carousel.use(swipe); carousel.unuse('swipe')
        })
        expect(await read(page)).toEqual(baseline)
      } finally { await page.evaluate(() => window.swipeStyle.carousel.destroy()) }
    }
  })
}
