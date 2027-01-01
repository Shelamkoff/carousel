import { test, expect } from '@playwright/test'

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const mode of ['open', 'closed']) for (const playback of ['autoplay', 'autoscroll']) {
    test(`playback recognizes focus assigned to a slide slot (${entry}, ${mode}, ${playback})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2025-12-31T23:59:00Z') })
      await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
      await page.route('**/__playback_slot_focus__', route => route.fulfill({ contentType: 'text/html', body: `
        <!doctype html><link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>` }))
      await page.goto('/__playback_slot_focus__')
      await page.evaluate(async ({ entry, mode, playback }) => {
        const { Carousel, createAutoplay, createAutoScroll } = await import(entry)
        const component = document.body.appendChild(document.createElement('div'))
        const shadow = component.attachShadow({ mode })
        const style = shadow.appendChild(document.createElement('style'))
        style.textContent = await fetch('/styles/carousel.css').then(response => response.text())
        const host = shadow.appendChild(document.createElement('section'))
        host.style.width = '500px'
        const slot = document.createElement('slot'); slot.name = 'slide'
        const outsideSlot = shadow.appendChild(document.createElement('slot')); outsideSlot.name = 'outside'
        const label = component.appendChild(document.createElement('label')); label.slot = 'slide'
        const editor = label.appendChild(document.createElement('input')); editor.id = 'slotted-editor'
        const button = component.appendChild(document.createElement('button'))
        button.slot = 'slide'; button.id = 'slotted-button'; button.textContent = 'Slide control'
        const outside = component.appendChild(document.createElement('button'))
        outside.slot = 'outside'; outside.id = 'slotted-outside'; outside.textContent = 'Outside the carousel'
        const native = document.createElement('button'); native.id = 'native-button'; native.textContent = 'Native slide control'
        const article = document.createElement('article'); article.style.height = '100px'; article.append(slot, native)
        const carousel = new Carousel(host, [{ content: () => article }, { content: '<article style="height:100px">Next</article>' }],
          { loop: true, transitionDuration: 0 })
        const controller = playback === 'autoplay'
          ? createAutoplay({ interval: 1000, pauseOnHover: false, pauseOnFocus: true })
          : createAutoScroll({ speed: 80, pauseOnHover: false, pauseOnFocus: true, respectReducedMotion: false })
        const events = []
        carousel.on(`${playback}:state`, state => events.push({ ...state }))
        editor.focus()
        carousel.use(controller)
        window.playbackSlot = { carousel, controller, component, editor, button, outside, native, events, host }
      }, { entry, mode, playback })
      const read = () => page.evaluate(() => {
        const fixture = window.playbackSlot
        return { ...fixture.controller.getState(), index: fixture.carousel.getIndex(),
          position: fixture.carousel.getRenderState().position, focused: document.activeElement?.id,
          events: fixture.events.map(event => event.running) }
      })
      try {
        expect(await read()).toMatchObject({ active: true, paused: true, running: false, index: 0, position: 0, focused: 'slotted-editor' })
        await page.clock.runFor(250)
        expect(await read()).toMatchObject({ paused: true, running: false, index: 0, position: 0 })
        if (playback === 'autoplay') expect((await read()).remaining).toBe(1000)
        await page.evaluate(() => { window.playbackSlot.events.length = 0 })
        await page.keyboard.press('Tab')
        expect(await read()).toMatchObject({ focused: 'slotted-button', paused: true, running: false })
        expect((await read()).events).not.toContain(true)
        await page.evaluate(() => window.playbackSlot.controller.start())
        expect(await read()).toMatchObject({ running: true, paused: false })
        await page.clock.runFor(250)
        if (playback === 'autoplay') expect((await read()).remaining).toBeLessThan(1000)
        else expect((await read()).position).toBeGreaterThan(0)
        await page.keyboard.press('Shift+Tab')
        expect(await read()).toMatchObject({ focused: 'slotted-editor', paused: true, running: false })
        await page.locator('#slotted-outside').focus()
        expect(await read()).toMatchObject({ focused: 'slotted-outside', running: true, paused: false })
        await page.evaluate(({ playback }) => {
          const fixture = window.playbackSlot
          fixture.carousel.unuse(playback)
          fixture.carousel.use(fixture.controller)
        }, { playback })
        expect(await read()).toMatchObject({ focused: 'slotted-outside', running: true, paused: false })
        await page.locator('#slotted-editor').focus()
        expect(await read()).toMatchObject({ focused: 'slotted-editor', paused: true, running: false })
        await page.evaluate(() => { const fixture = window.playbackSlot; fixture.events.length = 0; fixture.native.focus() })
        expect(await read()).toMatchObject({ paused: true, running: false })
        expect((await read()).events).not.toContain(true)
        await page.locator('#slotted-outside').focus()
        expect(await read()).toMatchObject({ running: true, paused: false })
      } finally {
        await page.evaluate(() => { const { carousel, component } = window.playbackSlot; carousel.destroy(); component.remove() })
      }
    })
  }
}
