import { test, expect } from '@playwright/test'

const fixture = `<!doctype html><html><head>
  <link rel="stylesheet" href="/styles/carousel.css">
  <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
  </head><body></body></html>`

test.beforeEach(async ({ page }) => {
  await page.route('**/__core_audit__', route => route.fulfill({ contentType: 'text/html', body: fixture }))
  await page.goto('/__core_audit__')
})

test('finite fractional layouts reach one stable final logical index', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createArrows, createDots } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '280px'
    document.body.append(host)
    const carousel = new Carousel(host, Array.from({ length: 5 }, (_, index) => ({ content: String(index) })), {
      slidesPerView: 2.8, transitionDuration: 0,
      plugins: [createArrows(), createDots()],
    })
    let changes = 0
    carousel.on('slide:change', () => changes++)
    carousel.goTo(3)
    const finalIndex = carousel.getIndex()
    const finalChanges = changes
    carousel.next()
    carousel.next()
    const result = { finalIndex, finalChanges, changes, index: carousel.getIndex() }
    carousel.destroy()
    return result
  })
  expect(result.finalIndex).toBe(3)
  expect(result.index).toBe(3)
  expect(result.changes).toBe(result.finalChanges)
})

test('render slots follow reordered originals and retire copies when looping is disabled', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '320px'
    document.body.append(host)
    const carousel = new Carousel(host, [
      { id: 'alpha', content: 'Alpha' }, { id: 'beta', content: 'Beta' },
    ], { loop: true, slidesPerView: 2.25, transitionDuration: 0 })
    const slots = () => carousel.getRenderState().slides.map(({ copy, index, element }) =>
      [copy, index, element.textContent])
    try {
      const before = slots()
      carousel.moveSlide(0, 1)
      const reordered = slots()
      carousel.update({ loop: false })
      return { before, reordered, finite: slots() }
    } finally { carousel.destroy() }
  })

  expect(result).toEqual({
    before: [[0, 0, 'Alpha'], [0, 1, 'Beta'], [1, 0, 'Alpha'], [1, 1, 'Beta'], [2, 0, 'Alpha'], [2, 1, 'Beta']],
    reordered: [[0, 0, 'Beta'], [0, 1, 'Alpha'], [1, 0, 'Beta'], [1, 1, 'Alpha'], [2, 0, 'Beta'], [2, 1, 'Alpha']],
    finite: [[0, 0, 'Beta'], [0, 1, 'Alpha']],
  })
})

test('interrupting a finite transition at its rounded index settles to an aligned position', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '100px'
    document.body.append(host)
    let context
    const carousel = new Carousel(host, Array.from({ length: 5 }, (_, index) => ({ content: String(index) })), {
      transitionDuration: 500,
      plugins: [{ name: 'position-observer', install(ctx) { context = ctx } }],
    })
    carousel.goTo(1)
    while (context.getPosition() < 60) await new Promise(requestAnimationFrame)
    carousel.goTo(1)
    await new Promise(resolve => setTimeout(resolve, 600))
    const result = { index: carousel.getIndex(), position: context.getPosition(), step: context.getStep() }
    carousel.destroy()
    return result
  })
  expect(result.index).toBe(1)
  expect(result.position).toBeCloseTo(result.step, 5)
})

test('several resizes during one transition preserve its destination', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '100px'
    document.body.append(host)
    const carousel = new Carousel(host, Array.from({ length: 6 }, (_, index) => ({ content: String(index) })), {
      transitionDuration: 600,
    })
    const frames = async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
    }
    await frames()
    carousel.goTo(3)
    host.style.width = '400px'
    await frames()
    host.style.width = '800px'
    await frames()
    await new Promise(resolve => setTimeout(resolve, 750))
    const result = { index: carousel.getIndex(), width: host.querySelector('.carousel__slide').offsetWidth }
    carousel.destroy()
    return result
  })
  expect(result.width).toBe(800)
  expect(result.index).toBe(3)
})

test('same-origin iframe elements use the owning viewport for responsive options', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const frame = document.createElement('iframe')
    frame.style.width = '320px'
    frame.src = '/__core_audit__'
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }))
    document.body.append(frame)
    await loaded
    const doc = frame.contentDocument
    const host = doc.createElement('div')
    host.style.width = '300px'
    doc.body.append(host)
    const element = doc.createElement('button')
    element.textContent = 'Iframe slide'
    let context
    const carousel = new Carousel(host, [{ content: element }, { content: 'Second' }, { content: 'Third' }], {
      transitionDuration: 0,
      breakpoints: { 600: { slidesPerView: 3 } },
      plugins: [{ name: 'options-observer', install(ctx) { context = ctx } }],
    })
    const initial = context.getSlidesPerView()
    frame.style.width = '800px'
    await new Promise(resolve => setTimeout(resolve, 100))
    const expanded = context.getSlidesPerView()
    const retained = host.querySelector('button') === element
    const content = host.querySelector('button')?.textContent
    carousel.destroy()
    frame.remove()
    return { initial, expanded, retained, content }
  })
  expect(result).toEqual({ initial: 1, expanded: 3, retained: false, content: 'Iframe slide' })
})

for (const transition of ['slide', 'fade']) {
  test(`${transition} retains the last destination when its viewport shrinks during navigation`, async ({ page }) => {
    const result = await page.evaluate(async transition => {
      const { Carousel } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '400px'
      document.body.append(host)
      let context
      const carousel = new Carousel(host, Array.from({ length: 5 }, (_, index) => ({ content: String(index) })), {
        transition, transitionDuration: 500,
        plugins: [{ name: 'position-observer', install(ctx) { context = ctx } }],
      })
      const events = []
      carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
      carousel.on('resize', () => events.push('resize'))
      carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
      carousel.on('slide:change', ({ index, prevIndex }) => events.push(`change:${prevIndex}:${index}`))
      try {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const completed = new Promise(resolve => carousel.once('transition:end', resolve))
        carousel.goTo(4)
        host.style.width = '200px'
        await completed
        await new Promise(requestAnimationFrame)
        return {
          index: carousel.getIndex(), position: context.getPosition(), step: context.getStep(), events,
          slideWidth: host.querySelector('.carousel__slide').getBoundingClientRect().width,
        }
      } finally {
        carousel.destroy()
      }
    }, transition)
    expect(result.index).toBe(4)
    expect(result.step).toBe(200)
    expect(result.slideWidth).toBe(200)
    expect(result.position).toBeCloseTo(4 * result.step, 5)
    expect(result.events).toEqual(['start:4', 'resize', 'end:4', 'change:0:4'])
  })
}

test('render navigation uses the rebuilt layout and yields to newer direct requests', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const results = []
    for (const { loop, freshTarget, insertionAction } of [
      { loop: false, freshTarget: null },
      { loop: true, freshTarget: null },
      { loop: false, freshTarget: 0 },
      { loop: false, freshTarget: 2 },
      { loop: false, freshTarget: null, insertionAction: 'next' },
      { loop: false, freshTarget: null, insertionAction: 'prev' },
    ]) {
      const host = document.createElement('div')
      host.style.width = '100px'
      document.body.append(host)
      let carousel, context
      let calls = 0
      carousel = new Carousel(host, [
        { content: () => {
          if (++calls === 2) carousel.goTo(1)
          return document.createElement('article')
        } },
        ...Array.from({ length: insertionAction ? 4 : 3 }, (_, index) => ({ content: String(index + 1) })),
      ], {
        loop, startIndex: insertionAction ? 2 : 0, transitionDuration: 0,
        slidesPerView: insertionAction ? 1 : 2, gap: insertionAction ? 0 : 10,
        plugins: [{ name: 'position-observer', install(ctx) { context = ctx } }],
      })
      const events = []
      carousel.on('resize', () => events.push('resize'))
      carousel.on('transition:start', ({ toIndex }) => events.push(`start:${toIndex}`))
      carousel.on('transition:end', ({ index }) => events.push(`end:${index}`))
      carousel.on('slide:change', ({ index }) => events.push(`change:${index}`))
      try {
        if (insertionAction) {
          carousel.addSlide({ content: () => {
            calls++
            carousel[insertionAction]()
            return document.createElement('article')
          } }, 0)
        } else carousel.refresh(0)
        const eventsAfterRebuild = [...events]
        if (freshTarget !== null) carousel.goTo(freshTarget)
        await Promise.resolve()
        const index = carousel.getIndex()
        results.push({
          index: carousel.getIndex(), position: context.getPosition(), step: context.getStep(),
          offset: context.getSlideElement(index).getBoundingClientRect().left
            - context.getViewport().getBoundingClientRect().left,
          calls, events, eventsAfterRebuild,
        })
      } finally {
        carousel.destroy()
        host.remove()
      }
    }
    return results
  })
  expect(results.map(({ index, position }) => ({ index, position }))).toEqual([
    { index: 1, position: 55 }, { index: 1, position: 55 },
    { index: 0, position: 0 }, { index: 2, position: 110 },
    { index: 4, position: 400 }, { index: 2, position: 200 },
  ])
  expect(results.map(({ events }) => events)).toEqual([
    ['resize', 'start:1', 'end:1', 'change:1'],
    ['resize', 'start:1', 'end:1', 'change:1'],
    ['resize'],
    ['resize', 'start:2', 'end:2', 'change:2'],
    ['resize', 'start:4', 'end:4', 'change:4'],
    ['resize', 'start:2', 'end:2', 'change:2'],
  ])
  expect(results.map(({ step }) => step)).toEqual([55, 55, 55, 55, 100, 100])
  for (const result of results) {
    expect(result.offset).toBeCloseTo(0, 5)
    expect(result.calls).toBe(2)
    expect(result.eventsAfterRebuild).toEqual(['resize'])
  }
})

for (const bundle of ['src', 'dist/src']) test(`destroy finishes native plugin and DOM cleanup despite a failing error reporter (${bundle})`, async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const results = await page.evaluate(async entry => {
    const { Carousel } = await import(entry)
    const original = console.error
    const unhandled = []
    const observe = event => {
      unhandled.push(event.reason)
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', observe)
    const results = []
    try {
      for (const hook of ['throw', 'async']) {
        for (const logger of ['normal', 'throws', 'rejects', 'thenable']) {
          const host = document.createElement('div')
          host.style.width = '360px'
          document.body.append(host)
          const cleanup = [], reports = []
          let hits = 0, adopted = 0
          const listener = () => hits++
          const failure = new Error('ordinary plugin cleanup failure')
          const loggerFailure = new Error('application logger failure')
          const good = {
            name: 'good',
            install() { document.addEventListener('audit-ping', listener) },
            destroy() { cleanup.push('good'); document.removeEventListener('audit-ping', listener) },
          }
          const bad = {
            name: 'bad',
            install() {},
            destroy() {
              cleanup.push('bad')
              if (hook === 'throw') throw failure
              return Promise.reject(failure)
            },
          }
          const carousel = new Carousel(host, [{ content: 'First' }, { content: 'Second' }], {
            transitionDuration: 0, plugins: [good, bad],
          })
          document.dispatchEvent(new Event('audit-ping'))
          console.error = function (message, error) {
            reports.push({ message, error, receiver: this })
            if (logger === 'throws') throw loggerFailure
            if (logger === 'rejects') return Promise.reject(loggerFailure)
            if (logger === 'thenable') return { then(resolve, reject) { adopted++; reject(loggerFailure) } }
          }
          const before = unhandled.length
          let threw = false
          try {
            try { carousel.destroy() } catch { threw = true }
            carousel.destroy()
            document.dispatchEvent(new Event('audit-ping'))
            await new Promise(resolve => setTimeout(resolve, 30))
            const observedCleanup = [...cleanup]
            const clean = !host.querySelector('.carousel')
            let reusable = false
            const replacementHost = document.createElement('div')
            replacementHost.style.width = '200px'
            document.body.append(replacementHost)
            const replacement = new Carousel(replacementHost, [{ content: 'Replacement' }], { transitionDuration: 0 })
            try {
              replacement.use(good)
              reusable = replacement.unuse(good.name)
            } catch { /* a stranded mount cannot be reused */ }
            finally { replacement.destroy(); replacementHost.remove() }

            results.push({
              hook, logger, threw, cleanup: observedCleanup, hits, adopted, clean, reusable,
              unhandled: unhandled.length - before,
              reported: reports.length === 1 && reports[0].receiver === console &&
                reports[0].message === 'Carousel: plugin "bad" failed to destroy' &&
                (hook === 'throw' ? reports[0].error === failure : reports[0].error instanceof TypeError),
            })
          } finally {
            // Release the probe's own listener even on the failing baseline.
            document.removeEventListener('audit-ping', listener)
            host.remove()
          }
        }
      }
    } finally {
      console.error = original
      window.removeEventListener('unhandledrejection', observe)
    }
    return results
  }, `/${bundle}/index.js`)
  expect(pageErrors).toEqual([])
  expect(results).toEqual(['throw', 'async'].flatMap(hook =>
    ['normal', 'throws', 'rejects', 'thenable'].map(logger => ({
      hook, logger, threw: false, cleanup: ['bad', 'good'], hits: 1,
      adopted: logger === 'thenable' ? 1 : 0, clean: true, reusable: true,
      unhandled: 0, reported: true,
    }))))
})

for (const bundle of ['src', 'dist/src']) test(`destroy finishes native cleanup despite a failing transition reporter (${bundle})`, async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const results = await page.evaluate(async entry => {
    const { Carousel } = await import(entry)
    const original = console.error
    const unhandled = []
    const observe = event => {
      unhandled.push(event.reason)
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', observe)
    const results = []
    try {
      for (const kind of ['cover', 'surfaces']) {
        for (const logger of ['normal', 'throws', 'rejects', 'thenable']) {
          const host = document.createElement('div')
          host.style.width = '360px'
          document.body.append(host)
          const reports = [], events = []
          let hits = 0, adopted = 0, transitionCleanup = 0, pluginCleanup = 0
          const listener = () => hits++
          const primary = new Error('ordinary transition cleanup failure')
          const loggerFailure = new Error('application logger failure')
          const plugin = {
            name: 'observer',
            install() { document.addEventListener('audit-ping', listener) },
            destroy() { pluginCleanup++; document.removeEventListener('audit-ping', listener) },
          }
          const create = () => ({
            render() {},
            destroy() { transitionCleanup++; throw primary },
          })
          const carousel = new Carousel(host, [{ content: 'First' }, { content: 'Second' }], {
            transitionDuration: 1000, plugins: [plugin],
            transition: { kind, name: 'retiring', ...(kind === 'cover' ? { create } : { createSurfaces: create }) },
          })
          carousel.on('destroy', () => events.push('destroy'))
          carousel.on('transition:error', () => events.push('error'))
          carousel.on('transition:end', () => events.push('end'))
          carousel.on('slide:change', () => events.push('change'))
          document.dispatchEvent(new Event('audit-ping'))
          carousel.next()
          const active = carousel.getRenderState().phase
          console.error = function (message, error) {
            reports.push({ message, error, receiver: this })
            if (logger === 'throws') throw loggerFailure
            if (logger === 'rejects') return Promise.reject(loggerFailure)
            if (logger === 'thenable') return { then(_, reject) { adopted++; reject(loggerFailure) } }
          }
          const before = unhandled.length
          let threw = false
          try {
            try { carousel.destroy() } catch { threw = true }
            carousel.destroy()
            document.dispatchEvent(new Event('audit-ping'))
            await new Promise(resolve => setTimeout(resolve, 30))
            const observedCleanup = pluginCleanup
            const clean = !host.querySelector('.carousel')
            let reusable = false
            const replacementHost = document.createElement('div')
            replacementHost.style.width = '200px'
            document.body.append(replacementHost)
            const replacement = new Carousel(replacementHost, [{ content: 'Replacement' }], { transitionDuration: 0 })
            try {
              replacement.use(plugin)
              reusable = replacement.unuse(plugin.name)
            } catch { /* an unretired owner cannot be reused */ }
            finally { replacement.destroy(); replacementHost.remove() }

            results.push({ kind, logger, active, threw, transitionCleanup, pluginCleanup: observedCleanup,
              events, hits, adopted, clean, reusable,
              unhandled: unhandled.length - before,
              reported: reports.length === 1 && reports[0].receiver === console &&
                reports[0].message === 'Carousel: transition "retiring" failed' &&
                reports[0].error === primary,
            })
          } finally {
            document.removeEventListener('audit-ping', listener)
            host.remove()
          }
        }
      }
    } finally {
      console.error = original
      window.removeEventListener('unhandledrejection', observe)
    }
    return results
  }, `/${bundle}/index.js`)
  expect(pageErrors).toEqual([])
  expect(results).toEqual(['cover', 'surfaces'].flatMap(kind =>
    ['normal', 'throws', 'rejects', 'thenable'].map(logger => ({
      kind, logger, active: 'animation', threw: false, transitionCleanup: 1, pluginCleanup: 1,
      events: ['destroy'], hits: 1, adopted: logger === 'thenable' ? 1 : 0,
      clean: true, reusable: true, unhandled: 0, reported: true,
    }))))
})
