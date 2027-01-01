import { test, expect } from '@playwright/test'

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`retired plugin render requests report failure without materializing content (${entry})`, async ({ page }) => {
    await page.route('**/__carousel_plugin_render_result__', route => route.fulfill({
      contentType: 'text/html',
      body: '<link rel="stylesheet" href="/styles/carousel.css"><div id="gallery" style="width:400px"></div><script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>',
    }))
    await page.goto('/__carousel_plugin_render_result__')
    const result = await page.evaluate(async entry => {
      const { Carousel } = await import(entry)
      const host = document.getElementById('gallery')
      const rendered = []
      const slide = id => ({ id, lazy: true, content() {
        rendered.push(id)
        const article = document.createElement('article')
        article.textContent = id
        return article
      } })
      const carousel = new Carousel(host, [{ content: 'first' }, slide('second'), slide('third')], {
        loop: false, transitionDuration: 0,
      })
      let context
      const plugin = { name: 'render-result', install(value) { context = value } }
      const result = {}
      try {
        carousel.use(plugin)
        result.liveMissing = context.renderSlide(-1)
        result.liveRender = context.renderSlide(1)
        result.liveAlreadyRendered = context.renderSlide(1)
        const former = context
        const queued = Promise.resolve().then(() => former.renderSlide(2))
        carousel.unuse(plugin.name)
        carousel.use(plugin)
        result.retired = await queued
        result.retiredAlreadyRendered = former.renderSlide(1)
        result.scroll = former.startContinuousScroll(30)
        result.untouched = !carousel.getSlideElement(2).querySelector('article')
        result.current = context.renderSlide(2)
        result.contents = rendered.slice()
        result.visible = carousel.getSlideElement(2).querySelector('article')?.textContent
        let failedContext
        try {
          carousel.use({ name: 'failed-render-result', install(value) {
            failedContext = value
            throw new Error('ordinary installation failure')
          } })
        } catch (error) { result.installError = error.message }
        result.failed = failedContext.renderSlide(2)
        carousel.destroy()
        result.destroyed = context.renderSlide(1)
        result.removed = !host.querySelector('.carousel')
        return result
      } finally { carousel.destroy() }
    }, entry)
    expect(result).toEqual({
      liveMissing: false, liveRender: true, liveAlreadyRendered: true,
      retired: false, retiredAlreadyRendered: false, scroll: null, untouched: true,
      current: true, contents: ['second', 'third'], visible: 'third',
      installError: 'ordinary installation failure', failed: false, destroyed: false, removed: true,
    })
  })
}
