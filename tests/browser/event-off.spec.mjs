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

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`core and plugin event listeners receive no owner while bound callbacks retain theirs (${entry})`, async ({ page }) => {
    await page.route('**/__carousel_receiver__', route => route.fulfill({
      contentType: 'text/html',
      body: '<link rel="stylesheet" href="/styles/carousel.css"><div id="gallery" style="width:400px"></div><script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>',
    }))
    await page.goto('/__carousel_receiver__')
    await page.evaluate(async entry => {
      'use strict'
      const { Carousel, createArrows } = await import(entry)
      const carousel = new Carousel(document.getElementById('gallery'), [
        { content: '<div>One</div>' }, { content: '<div>Two</div>' }, { content: '<div>Three</div>' },
      ], { loop: false, transitionDuration: 0, plugins: [createArrows()] })
      const calls = [], boundCalls = []
      const listener = name => function ({ index }) { calls.push([name, this === undefined, index]) }
      const owner = { listener({ index }) { boundCalls.push([this === owner, index]) } }
      const bound = owner.listener.bind(owner)
      const retainedCore = listener('core:on')
      const disposeCore = carousel.on('slide:change', retainedCore)
      carousel.once('slide:change', listener('core:once'))
      carousel.on('slide:change', bound)
      carousel.once('slide:change', bound)
      carousel.use({
        name: 'receiver-check',
        install(ctx) {
          ctx.on('slide:change', listener('plugin:on'))
          ctx.once('slide:change', listener('plugin:once'))
          ctx.on('slide:change', bound)
          ctx.once('slide:change', bound)
        },
      })
      carousel.off('slide:change', owner.listener)
      window.receiverFixture = { carousel, calls, boundCalls, bound, retainedCore, disposeCore }
    }, entry)
    try {
      await page.getByRole('button', { name: 'Next slide' }).click()
      expect(await page.evaluate(() => {
        const { calls, boundCalls } = window.receiverFixture
        return { calls, boundCalls }
      })).toEqual({
        calls: [['core:on', true, 1], ['core:once', true, 1], ['plugin:on', true, 1], ['plugin:once', true, 1]],
        boundCalls: [[true, 1], [true, 1], [true, 1], [true, 1]],
      })
      await page.evaluate(() => {
        const { carousel, retainedCore, disposeCore, bound } = window.receiverFixture
        carousel.off('slide:change', retainedCore)
        disposeCore(); disposeCore()
        carousel.off('slide:change', bound)
      })
      await page.getByRole('button', { name: 'Next slide' }).click()
      expect(await page.evaluate(() => {
        const { calls, boundCalls } = window.receiverFixture
        return { calls: calls.slice(4), boundCalls: boundCalls.slice(4) }
      })).toEqual({ calls: [['plugin:on', true, 2]], boundCalls: [[true, 2]] })
      await page.evaluate(() => window.receiverFixture.carousel.unuse('receiver-check'))
      await page.getByRole('button', { name: 'Previous slide' }).click()
      expect(await page.evaluate(() => {
        const { calls, boundCalls } = window.receiverFixture
        return [calls.length, boundCalls.length]
      })).toEqual([5, 5])
    } finally { await page.evaluate(() => window.receiverFixture.carousel.destroy()) }
  })
}
