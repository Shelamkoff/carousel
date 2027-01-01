import { test, expect } from '@playwright/test'

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`core option reads retain current selection and omitted settings (${entry})`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 })
    await page.route('**/__carousel_core_options__', route => route.fulfill({
      contentType: 'text/html',
      body: '<link rel="stylesheet" href="/styles/carousel.css"><div id="host" style="width:400px"></div><script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>',
    }))
    await page.goto('/__carousel_core_options__')
    const result = await page.evaluate(async entry => {
      const { Carousel } = await import(entry)
      const host = document.querySelector('#host')
      const slides = ['A', 'B', 'C', 'D'].map(id => ({
        id, content: () => { const input = document.createElement('input'); input.value = id; return input },
      }))
      const carousel = new Carousel(host, slides, { startIndex: 1, transitionDuration: 0 })
      const root = host.querySelector('.carousel')
      const retained = carousel.getSlideElement(2)
      retained.querySelector('input').value = 'retained edited state'
      const read = () => ({
        index: carousel.getIndex(), current: carousel.getSlide()?.id,
        sameWrapper: carousel.getSlideElement() === retained,
        value: carousel.getSlideElement().querySelector('input').value,
        label: root.getAttribute('aria-label'), step: carousel.getRenderState().step,
      })
      let optionReads = 0, mapReads = 0, fieldReads = 0
      carousel.update({
        get gap() {
          optionReads++
          carousel.update({ ariaLabel: 'Latest label' })
          carousel.goTo(2)
          return 24
        },
      })
      const first = read()
      carousel.update({
        get breakpoints() {
          mapReads++
          return {
            600: {
              get gap() {
                fieldReads++
                carousel.update({ ariaLabel: 'Latest responsive label' })
                return 32
              },
            },
          }
        },
      })
      const second = read()
      let destroyCount = 0, thrown = null
      carousel.on('destroy', () => destroyCount++)
      try {
        carousel.update({ get gap() { carousel.destroy(); return 5 } })
      } catch (error) { thrown = error.message }
      return {
        first, second, optionReads, mapReads, fieldReads, destroyCount, thrown,
        gone: !host.firstElementChild, state: carousel.getRenderState(),
      }
    }, entry)
    expect(result).toEqual({
      first: { index: 2, current: 'C', sameWrapper: true, value: 'retained edited state', label: 'Latest label', step: 424 },
      second: { index: 2, current: 'C', sameWrapper: true, value: 'retained edited state', label: 'Latest responsive label', step: 432 },
      optionReads: 1, mapReads: 1, fieldReads: 1, destroyCount: 1, thrown: null, gone: true, state: null,
    })
  })
}
