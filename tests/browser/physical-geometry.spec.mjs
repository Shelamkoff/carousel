import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/__physical_geometry__', route => route.fulfill({
    contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
  }))
  await page.goto('/__physical_geometry__')
})

for (const orientation of ['horizontal', 'vertical']) {
  test(`${orientation} physical measurements match painted cards before and after responsive resize`, async ({ page }) => {
    await page.evaluate(async orientation => {
      const { Carousel } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '400px'
      document.body.append(host)
      let calls = 0
      const geometry = { name: 'responsive-cards', measure({ viewportSize, slides, gap }) {
        calls++
        let offset = 0
        const measured = slides.map(slide => {
          const size = viewportSize * slide.meta.ratio
          const result = { offset, size }; offset += size + gap; return result
        })
        return { slides: measured }
      } }
      const carousel = new Carousel(host, [.35, .8, .55, .7, .4].map((ratio, id) => ({ id,
        meta: { ratio }, content: `<article style="min-height:110px;background:#ddd"><input value="Slide ${id}"></article>`,
      })), { geometry, orientation, viewportHeight: 300, gap: 12, transitionDuration: 0 })
      const originals = carousel.getSlideElements()
      window.physical = { carousel, host, originals, calls: () => calls,
        inspect() {
          const viewport = host.querySelector('.carousel__viewport').getBoundingClientRect()
          const start = orientation === 'vertical' ? 'top' : 'left'
          const size = orientation === 'vertical' ? 'height' : 'width'
          return carousel.getRenderState().slides.map(slot => {
            const bounds = slot.element.getBoundingClientRect()
            return { offset: slot.offset, actualOffset: bounds[start] - viewport[start],
              size: slot.size, actualSize: bounds[size] }
          })
        },
      }
      carousel.goTo(4)
    }, orientation)
    const initial = await page.evaluate(() => ({
      slots: physical.inspect(), index: physical.carousel.getIndex(),
      end: physical.carousel.getNavigationGeometry().lastIndex, calls: physical.calls(),
    }))
    expect(initial.index).toBe(initial.end)
    expect(initial.calls).toBe(1)
    for (const slot of initial.slots) {
      expect(slot.actualOffset).toBeCloseTo(slot.offset, 1)
      expect(slot.actualSize).toBeCloseTo(slot.size, 1)
    }
    await page.evaluate(orientation => {
      if (orientation === 'horizontal') physical.host.style.width = '280px'
      else physical.host.querySelector('.carousel__viewport').style.height = '220px'
    }, orientation)
    await expect.poll(() => page.evaluate(() => physical.calls())).toBe(2)
    const resized = await page.evaluate(() => ({
      slots: physical.inspect(), index: physical.carousel.getIndex(),
      end: physical.carousel.getNavigationGeometry().lastIndex,
      retained: physical.originals.every((element, index) => element === physical.carousel.getSlideElement(index)),
    }))
    expect(resized.index).toBe(Math.min(initial.index, resized.end))
    expect(resized.retained).toBe(true)
    for (const slot of resized.slots) {
      expect(slot.actualOffset).toBeCloseTo(slot.offset, 1)
      expect(slot.actualSize).toBeCloseTo(slot.size, 1)
    }
    await page.evaluate(() => physical.carousel.destroy())
  })
}

test('a short physical cycle covers the viewport and keeps its most visible occurrence interactive', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div'); host.style.width = '520px'; document.body.append(host)
    const probe = { name: 'physical-drag', install(ctx) { this.ctx = ctx } }
    const carousel = new Carousel(host, [0, 1].map(id => ({ id,
      content: `<button style="height:100px;width:100%">Card ${id}</button>`,
    })), { loop: true, transitionDuration: 0, plugins: [probe], geometry: {
      name: 'short-cycle', measure() {
        return { slides: [{ offset: 0, size: 80 }, { offset: 80, size: 120 }], loopLength: 200 }
      },
    } })
    try {
      const snapshots = []
      for (const position of [-230, -20, 0, 50, 170, 240, 430]) {
        probe.ctx.setPositionDrag(position)
        const frame = carousel.getRenderState()
        const visible = frame.slides.filter(slot => slot.visible > 0).sort((a, b) => a.offset - b.offset)
        snapshots.push({
          filled: visible[0].offset <= 0 && visible.at(-1).offset + visible.at(-1).size >= 520
            && visible.slice(1).every((slot, i) => Math.abs(slot.offset - visible[i].offset - visible[i].size) < .01),
          interactive: [0, 1].every(index => {
            const group = frame.slides.filter(slot => slot.index === index)
            const original = group.find(slot => !slot.isCopy)
            const overlap = slot => slot.visible * slot.size
            return overlap(original) >= Math.max(...group.map(overlap)) - .01
              && !original.element.inert && group.filter(slot => slot.isCopy).every(slot => slot.element.inert)
          }),
        })
      }
      return snapshots
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual(Array(7).fill({ filled: true, interactive: true }))
})

for (const hook of ['measure', 'error']) {
  test(`point content update from geometry ${hook} during resize preserves the new measurement`, async ({ page }) => {
    const result = await page.evaluate(async hook => {
      const { Carousel } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '200px'
      document.body.append(host)
      let carousel, reenter = false, calls = 0, errors = 0
      const geometry = { name: 'responsive', measure({ viewportSize, count }) {
        calls++
        if (reenter) {
          reenter = false
          if (hook === 'error') throw new Error('resize measurement failed')
          carousel.updateSlide(0, { content: '<article>Latest content</article>' })
        }
        return { slides: Array.from({ length: count }, (_, index) => ({
          offset: index * viewportSize / 2, size: viewportSize / 2,
        })), maxPosition: (count - 1) * viewportSize / 2 }
      } }
      carousel = new Carousel(host, [0, 1, 2].map(id => ({ id,
        content: `<article style="height:80px">${id}</article>`,
      })), { geometry, transitionDuration: 0 })
      carousel.on('geometry:error', () => {
        errors++
        carousel.updateSlide(0, { content: '<article>Latest content</article>' })
      })
      try {
        carousel.goTo(1)
        await new Promise(requestAnimationFrame)
        reenter = true
        host.style.width = '400px'
        for (let index = 0; index < 8; index++) await new Promise(requestAnimationFrame)
        return { width: host.clientWidth, modelViewport: carousel.getNavigationGeometry().viewportSize,
          uniform: carousel.getNavigationGeometry().uniform,
          renderedViewport: carousel.getRenderState().viewportSize, calls, errors,
          index: carousel.getIndex(), text: carousel.getSlideElement(0).textContent,
          widths: carousel.getSlideElements().map(node => node.style.width) }
      } finally { carousel.destroy(); host.remove() }
    }, hook)
    expect(result.modelViewport).toBe(result.width)
    expect(result.renderedViewport).toBe(result.width)
    expect(result.uniform).toBe(hook === 'error')
    expect(result.widths).toEqual(Array(3).fill(hook === 'error' ? '400px' : '200px'))
    expect(result.text).toBe('Latest content')
    expect(result.index).toBe(1)
    expect(result.errors).toBe(hook === 'error' ? 1 : 0)
  })
}

test('native responsive breakpoint settles a pending variable-geometry positional navigation', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 })
  await page.clock.install()
  await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '100%'
    document.body.append(host)
    const carousel = new Carousel(host, [.8, .9, 1.1, .7, .9].map((ratio, id) => ({
      id, meta: { ratio }, content: '<article style="height:100px">Card</article>',
    })), {
      transition: 'slide', transitionDuration: 4000, gap: 0,
      breakpoints: { 1000: { slidesPerView: 2.8 } },
      geometry: { name: 'responsive-unequal-cards', measure({ viewportSize, slides }) {
        let offset = 0
        return { slides: slides.map(slide => {
          const size = viewportSize * slide.meta.ratio
          const record = { offset, size }; offset += size; return record
        }) }
      } },
    })
    const events = [], resizes = []
    carousel.on('resize', ({ slidesPerView }) => resizes.push(slidesPerView))
    carousel.on('transition:end', ({ index }) => events.push(['end', index]))
    carousel.on('slide:change', ({ index, prevIndex }) => events.push(['change', prevIndex, index]))
    window.physical = { carousel, host, events, resizes, originals: carousel.getSlideElements() }
    carousel.goTo(2)
  })
  await page.clock.runFor(40)
  expect(await page.evaluate(() => physical.carousel.getIndex())).toBe(0)
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect.poll(async () => {
    await page.clock.runFor(20)
    return page.evaluate(() => physical.resizes.includes(2.8))
  }).toBe(true)
  const read = () => page.evaluate(() => {
    const { carousel, host, originals, events } = physical
    const model = carousel.getNavigationGeometry()
    const viewport = host.querySelector('.carousel__viewport').getBoundingClientRect()
    const card = carousel.getSlideElement(2).getBoundingClientRect()
    return {
      index: carousel.getIndex(), phase: carousel.getRenderState().phase,
      position: carousel.getRenderState().position,
      expectedPosition: model.indexToPosition(2),
      paintedOffset: card.left - viewport.left,
      retained: originals.every((slide, index) => slide === carousel.getSlideElement(index)),
      events: [...events],
    }
  })
  const settled = await read()
  expect(settled).toMatchObject({
    index: 2, phase: 'idle', retained: true, events: [['end', 2], ['change', 0, 2]],
  })
  expect(settled.position).toBeCloseTo(settled.expectedPosition, 6)
  expect(settled.paintedOffset).toBeCloseTo(0, 1)
  await page.clock.runFor(4200)
  expect(await read()).toEqual(settled)
  await page.evaluate(() => physical.carousel.destroy())
})

test('a later loop occurrence enters the viewport across long custom spacing without a missing card', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createSlideEffect } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '400px'
    document.body.append(host)
    const probe = { name: 'spacing-drag', install(ctx) { this.ctx = ctx } }
    const effect = createSlideEffect({
      name: 'spacing-progress',
      create({ setStyle }) {
        return { render(frame) {
          for (const slot of frame.slides) setStyle(slot.element, '--probe-progress', String(slot.progress))
        } }
      },
    })
    const carousel = new Carousel(host, [0, 1, 2].map(id => ({
      id, content: '<button style="height:100px;width:100%">Card ' + id + '</button>',
    })), {
      loop: true, gap: 0, transitionDuration: 0, plugins: [probe, effect],
      geometry: { name: 'spaced-overlap', measure() {
        return { slides: [{ offset: 0, size: 100 }, { offset: 800, size: 180 }, { offset: 900, size: 100 }], loopLength: 1000 }
      } },
    })
    try {
      const original = carousel.getSlideElement(0)
      const input = original.querySelector('button')
      const viewport = host.querySelector('.carousel__viewport')
      let clicks = 0
      input.addEventListener('click', () => clicks++)
      const snapshots = []
      for (const position of [600, 601, 700, 799, 800, -300, 1700]) {
        probe.ctx.setPositionDrag(position)
        const frame = carousel.getRenderState()
        const slot = frame.slides.find(slot => slot.index === 0)
        const bounds = viewport.getBoundingClientRect()
        const rect = original.getBoundingClientRect()
        const observed = Math.max(0, Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left))
        const sample = { position, visualSlots: frame.slides.length,
          original: slot.element === original && !slot.isCopy && !slot.element.inert,
          visible: slot.visible * slot.size, paintedVisible: observed,
          offset: slot.offset, paintedOffset: rect.left - bounds.left,
          progress: slot.progress, effectProgress: Number(original.style.getPropertyValue('--probe-progress')) }
        if (position === 700) {
          const hit = document.elementFromPoint(bounds.left + 350, bounds.top + 50)
          sample.hitOriginal = hit === input
          if (hit === input) hit.click()
        }
        snapshots.push(sample)
      }
      carousel.goTo(0)
      return { snapshots, clicks, selected: carousel.getIndex(), retained: carousel.getSlideElement(0).querySelector('button') === input }
    } finally { carousel.destroy(); host.remove() }
  })
  for (const sample of result.snapshots) {
    const normalized = ((sample.position % 1000) + 1000) % 1000
    const visible = Math.max(0, Math.min(100, 400 - (1000 - normalized)))
    expect(sample.visualSlots).toBe(3)
    expect(sample.original).toBe(true)
    expect(sample.visible).toBeCloseTo(visible, 5)
    expect(sample.paintedVisible).toBeCloseTo(visible, 1)
    expect(sample.paintedOffset).toBeCloseTo(sample.offset, 1)
    expect(sample.effectProgress).toBeCloseTo(sample.progress, 5)
    if (visible > 0) expect(sample.offset).toBeCloseTo(1000 - normalized, 5)
  }
  expect(result.snapshots.find(sample => sample.position === 700).hitOriginal).toBe(true)
  expect(result.clicks).toBe(1)
  expect(result.selected).toBe(0)
  expect(result.retained).toBe(true)
})

for (const deviceScaleFactor of [1, 4]) {
  test(`fractional viewport boxes drive physical geometry and fill the selected card at DPR ${deviceScaleFactor}`, async ({ browser, baseURL }) => {
    test.setTimeout(30000)
    const page = await browser.newPage({ baseURL, deviceScaleFactor, viewport: { width: 800, height: 600 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/__fractional_viewport__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
        <style>body{margin:0}</style>` }))
      await page.goto('/__fractional_viewport__')
      const run = await page.evaluate(async () => {
        const { Carousel } = await import('/src/index.js')
        const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame) }
        const frames = []
        for (const orientation of ['horizontal', 'vertical']) {
          const vertical = orientation === 'vertical'
          const initial = vertical ? 280.25 : 360.25
          const dimension = vertical ? 'height' : 'width'
          const leading = vertical ? 'top' : 'left'
          const trailing = vertical ? 'bottom' : 'right'
          for (const variant of ['finite-single', 'finite', 'loop', 'custom']) for (const scale of [1, .75]) {
            const count = variant === 'finite-single' ? 1 : 3
            const host = document.createElement('section')
            host.style.cssText = `width:360.25px;--carousel-vertical-height:280.25px;transform:scale(${scale});transform-origin:top left`
            document.body.append(host)
            const cards = Array.from({ length: count }, (_, index) => {
              const card = document.createElement('article')
              card.style.cssText = `height:${vertical ? '100%' : '100px'};background:${index ? 'red' : 'green'}`
              return { id: index, content: () => card }
            })
            const options = { orientation, slidesPerView: 1, gap: 0, loop: variant === 'loop', transitionDuration: 0 }
            if (variant === 'custom') options.geometry = { name: 'one-viewport', measure({ viewportSize, slides }) {
              return { slides: slides.map((_, index) => ({ offset: index * viewportSize, size: viewportSize })) }
            } }
            const carousel = new Carousel(host, cards, options)
            const viewport = host.querySelector('.carousel__viewport')
            const originals = carousel.getSlideElements()
            let resize = 0
            carousel.on('resize', () => resize++)
            const snapshot = (phase, expected) => {
              const box = viewport.getBoundingClientRect()
              const selected = carousel.getSlideElement()
              const card = selected.getBoundingClientRect()
              // A single card has no neighboring hit-test target and can
              // independently expose the formerly uncovered fractional edge.
              const hit = document.elementFromPoint(vertical ? box.left + 5 : box.right - .0625 * scale,
                vertical ? box.bottom - .0625 * scale : box.top + 5)
              const geometry = carousel.getNavigationGeometry()
              frames.push({ orientation, variant, scale, phase, expected, viewport: box[dimension] / scale,
                model: geometry.viewportSize, size: card[dimension] / scale, end: (card[trailing] - box[leading]) / scale,
                selectedHit: selected.contains(hit), index: carousel.getIndex(), resize,
                retained: originals.every((element, index) => carousel.getSlideElement(index) === element) })
            }
            const setSize = size => {
              if (vertical) host.style.setProperty('--carousel-vertical-height', size + 'px')
              else host.style.width = size + 'px'
            }
            try {
              await settle(); snapshot('initial', initial)
              setSize(initial + .125); await settle(); snapshot('grow', initial + .125)
              setSize(initial - .125); await settle(); snapshot('shrink', initial - .125)
              setSize(Math.ceil(initial)); await settle(); snapshot('integer', Math.ceil(initial))
              carousel.goTo(count - 1); await settle(); snapshot('end', Math.ceil(initial))
            } finally { carousel.destroy(); host.remove() }
          }
        }
        // Keep the prior border-box semantics for decorated viewports, without
        // measuring transformed rectangles or changing the viewport's own CSS.
        const decorated = []
        for (const orientation of ['horizontal', 'vertical']) for (const boxSizing of ['content-box', 'border-box']) {
          const host = document.createElement('div')
          host.style.cssText = 'width:360px;transform:scale(.75);transform-origin:top left'
          document.body.append(host)
          const carousel = new Carousel(host, [{ content: 'A' }, { content: 'B' }], { orientation, viewportHeight: 280, transitionDuration: 0 })
          const viewport = host.querySelector('.carousel__viewport')
          Object.assign(viewport.style, { boxSizing, width: '360.25px', height: '280.25px',
            padding: '.125px .25px .25px .125px', border: '1px solid transparent' })
          try {
            await settle()
            const box = viewport.getBoundingClientRect()
            decorated.push({ orientation, boxSizing, actual: box[orientation === 'vertical' ? 'height' : 'width'] / .75,
              model: carousel.getNavigationGeometry().viewportSize })
          } finally { carousel.destroy(); host.remove() }
        }
        return { frames, decorated }
      })
      expect(run.frames).toHaveLength(80)
      for (const frame of run.frames) {
        const message = JSON.stringify(frame)
        expect(frame.viewport, message).toBeCloseTo(frame.expected, 3)
        expect(frame.model, message).toBeCloseTo(frame.expected, 3)
        expect(frame.size, message).toBeCloseTo(frame.expected, 3)
        expect(frame.end, message).toBeCloseTo(frame.expected, 3)
        expect(frame.retained, message).toBe(true)
        expect(frame.resize, message).toBe({ initial: 0, grow: 1, shrink: 2, integer: 3, end: 3 }[frame.phase])
        if (frame.variant === 'finite-single') expect(frame.selectedHit, message).toBe(true)
        expect(frame.index, message).toBe(frame.phase === 'end' && frame.variant !== 'finite-single' ? 2 : 0)
      }
      expect(run.decorated).toHaveLength(4)
      for (const decorated of run.decorated) expect(decorated.model, JSON.stringify(decorated)).toBeCloseTo(decorated.actual, 3)

      // Compare pixels with independent native CSS geometry. The browser may
      // rasterize the exact quarter-pixel outer edge to white even for a
      // plain, correctly sized element; it is not a carousel geometry error.
      // At an interior fractional card boundary, however, the former rounded
      // viewport size painted the next (red) card instead of the selected one.
      if (deviceScaleFactor === 4) {
        for (const orientation of ['horizontal', 'vertical']) for (const sample of ['edge', 'interior']) {
          const pixels = []
          for (const kind of ['plain', 'carousel']) {
            const point = await page.evaluate(async ({ orientation, sample, kind }) => {
              const { Carousel } = await import('/src/index.js')
              const vertical = orientation === 'vertical'
              const interior = sample === 'interior'
              const size = interior ? 360.375 : vertical ? 280.25 : 360.25
              const perView = interior ? 1.1 : 1
              const host = document.createElement('div')
              host.style.cssText = `width:${vertical ? 360.375 : size}px;--carousel-vertical-height:${size}px;margin:12px`
              document.body.append(host)
              const cards = (interior ? ['rgb(0,128,0)', 'rgb(255,0,0)'] : ['rgb(0,128,0)']).map(color => {
                const card = document.createElement('article')
                card.style.cssText = `height:${vertical ? '100%' : '100px'};background:${color}`
                return card
              })
              let carousel, viewport
              if (kind === 'carousel') {
                carousel = new Carousel(host, cards.map(content => ({ content: () => content })),
                  { orientation, slidesPerView: perView, transitionDuration: 0 })
                viewport = host.querySelector('.carousel__viewport')
              } else {
                viewport = document.createElement('div')
                viewport.style.cssText = `position:relative;overflow:hidden;width:100%;height:${vertical ? size : 100}px`
                host.append(viewport)
                const track = document.createElement('div')
                track.style.cssText = `display:flex;flex-direction:${vertical ? 'column' : 'row'};will-change:transform;transform:translate3d(0,0,0)`
                viewport.append(track)
                for (const card of cards) {
                  const wrapper = document.createElement('div')
                  wrapper.style.cssText = `box-sizing:border-box;overflow:hidden;flex-shrink:0;${vertical ? 'height' : 'width'}:${size / perView}px`
                  wrapper.append(card)
                  track.append(wrapper)
                }
              }
              window.pixelFixture = { carousel, host }
              await new Promise(requestAnimationFrame)
              const box = viewport.getBoundingClientRect()
              // 360.375 / 1.1 = 327.6136..., versus the old 360 / 1.1
              // = 327.2727.... The DPR4 sample pixel center (327.375)
              // lies strictly between those two layout boundaries.
              const boundary = 327.25
              return {
                x: vertical ? Math.floor((box.left + 10) * 4) : interior ? Math.floor((box.left + boundary) * 4) : Math.floor(box.right * 4) - 1,
                y: vertical ? interior ? Math.floor((box.top + boundary) * 4) : Math.floor(box.bottom * 4) - 1 : Math.floor((box.top + 10) * 4),
              }
            }, { orientation, sample, kind })
            const screenshot = await page.screenshot()
            pixels.push(await page.evaluate(async ({ data, point }) => {
              const image = new Image()
              image.src = 'data:image/png;base64,' + data
              await image.decode()
              const canvas = document.createElement('canvas')
              canvas.width = canvas.height = 1
              const context = canvas.getContext('2d')
              context.drawImage(image, point.x, point.y, 1, 1, 0, 0, 1, 1)
              return [...context.getImageData(0, 0, 1, 1).data]
            }, { data: screenshot.toString('base64'), point }))
            await page.evaluate(() => { pixelFixture.carousel?.destroy(); pixelFixture.host.remove() })
          }
          if (sample === 'interior') expect(pixels[0], orientation + ' independent native control').toEqual([0, 128, 0, 255])
          expect(pixels[1], orientation + ' ' + sample).toEqual(pixels[0])
        }
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

test('four measured third-width cards have only two finite destinations', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createDots } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '320px'
    document.body.append(host)
    const carousel = new Carousel(host, ['one', 'two', 'three', 'four'].map(content => ({ content })), {
      slidesPerView: 3, slidesPerScroll: 1, transitionDuration: 0, plugins: [createDots()],
      geometry: { name: 'thirds', measure({ viewportSize, slides }) {
        const size = viewportSize / 3
        return { slides: slides.map(({ index }) => ({ offset: index * size, size })) }
      } },
    })
    try {
      carousel.next()
      carousel.next()
      return { lastIndex: carousel.getNavigationGeometry().lastIndex, dots: host.querySelectorAll('.carousel__dot').length,
        last: carousel.getIndex() }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({ lastIndex: 1, dots: 2, last: 1 })
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const mode of ['hidden', 'detached']) {
    test(`unmeasured physical geometry retains start selection until measurable (${entry}, ${mode})`, async ({ page }) => {
      const results = await page.evaluate(async ({ entry, mode }) => {
        const { Carousel } = await import(entry)
        const results = []
        for (const loop of [false, true]) {
          for (const startIndex of [3, 4]) {
            const host = document.createElement('div')
            host.style.width = '400px'
            if (mode === 'hidden') {
              host.style.display = 'none'
              document.body.append(host)
            }
            const carousel = new Carousel(host, Array.from({ length: 5 }, (_, id) => ({
              id, content: `<article style="height:80px">Card ${id}</article>`,
            })), {
              loop, slidesPerView: 2, startIndex, transitionDuration: 0,
              geometry: { name: 'proportional', measure({ viewportSize, count }) {
                const size = viewportSize / 2
                return { slides: Array.from({ length: count }, (_, index) => ({ offset: index * size, size })) }
              } },
            })
            try {
              const initial = { index: carousel.getIndex(), viewport: carousel.getNavigationGeometry().viewportSize,
                cycle: carousel.getNavigationGeometry().loopLength }
              const originals = carousel.getSlideElements()
              if (mode === 'hidden') host.style.display = ''
              else document.body.append(host)
              for (let i = 0; i < 120 && carousel.getNavigationGeometry().viewportSize !== 400; i++) {
                await new Promise(resolve => requestAnimationFrame(resolve))
              }
              results.push({ loop, startIndex, initial, measured: carousel.getNavigationGeometry().viewportSize,
                index: carousel.getIndex(), selected: carousel.getSlide().id, last: carousel.getNavigationGeometry().lastIndex,
                retained: originals.every((element, index) => element === carousel.getSlideElement(index)) })
            } finally { carousel.destroy(); host.remove() }
          }
        }
        // A measurable viewport may intentionally have zero slots and no
        // physical destination beyond index zero. Do not retain a deferred
        // hidden start when that geometry becomes measurable.
        const host = document.createElement('div')
        host.style.cssText = 'width:400px;display:none'
        document.body.append(host)
        const carousel = new Carousel(host, ['a', 'b', 'c'].map(content => ({ content })), {
          startIndex: 2, geometry: { name: 'zero', measure({ count }) {
            return { slides: Array.from({ length: count }, () => ({ offset: 0, size: 0 })) }
          } },
        })
        try {
          const initial = carousel.getIndex()
          host.style.display = ''
          for (let i = 0; i < 120 && carousel.getNavigationGeometry().viewportSize !== 400; i++) {
            await new Promise(resolve => requestAnimationFrame(resolve))
          }
          results.push({ intentional: true, initial, measured: carousel.getNavigationGeometry().viewportSize,
            index: carousel.getIndex(), last: carousel.getNavigationGeometry().lastIndex })
        } finally { carousel.destroy(); host.remove() }
        return results
      }, { entry, mode })
      const expected = []
      for (const loop of [false, true]) for (const startIndex of [3, 4]) {
        const index = loop ? startIndex : Math.min(startIndex, 3)
        expected.push({ loop, startIndex, initial: { index: startIndex, viewport: 0, cycle: 0 },
          measured: 400, index, selected: index, last: 3, retained: true })
      }
      expected.push({ intentional: true, initial: 2, measured: 400, index: 0, last: 0 })
      expect(results).toEqual(expected)
    })
  }
}
