import { test, expect } from '@playwright/test'

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`off by original callback retires one-time navigation listeners (${entry})`, async ({ page }) => {
    await page.route('**/__carousel_event_off__', route => route.fulfill({
      contentType: 'text/html',
      body: '<div id="gallery"></div><script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>',
    }))
    await page.goto('/__carousel_event_off__')
    await page.evaluate(async entry => {
      const { Carousel, createArrows } = await import(entry)
      const carousel = new Carousel(document.getElementById('gallery'), [
        { content: 'One' }, { content: 'Two' },
      ], { loop: false, transitionDuration: 0, plugins: [createArrows()] })
      const calls = window.navigationCalls = []
      const listener = ({ index }) => calls.push(index)
      carousel.once('transition:end', listener)
      carousel.on('slide:change', listener)
      carousel.once('slide:change', listener)
      carousel.once('slide:change', listener)
      carousel.off('slide:change', listener)
    }, entry)
    await page.getByRole('button', { name: 'Next slide' }).click()
    expect(await page.evaluate(() => window.navigationCalls)).toEqual([1])
    await page.getByRole('button', { name: 'Previous slide' }).click()
    expect(await page.evaluate(() => window.navigationCalls)).toEqual([1])
  })
}
