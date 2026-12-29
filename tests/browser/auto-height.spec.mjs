import { test, expect } from '@playwright/test'

for (const loop of [false, true]) for (const mounted of [false, true]) {
  test(`auto-height media resizes without browser errors (${mounted ? 'mounted' : 'detached'} construction, loop ${loop})`, async ({ page }) => {
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.addInitScript(() => {
      window.resizeErrors = []
      window.addEventListener('error', event => window.resizeErrors.push(event.message))
      window.addEventListener('unhandledrejection', event => window.resizeErrors.push(String(event.reason)))
    })
    await page.route('**/__auto_height__', route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
        </head><body></body></html>`,
    }))
    await page.goto('/__auto_height__')
    const result = await page.evaluate(async ({ mounted, loop }) => {
      const { Carousel } = await import('/src/index.js')
      const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwKZz9HwAEvQJYppltbwAAAABJRU5ErkJggg=='
      const host = document.createElement('section')
      host.style.width = '640px'
      const figures = await Promise.all(['Alpha', 'Bravo'].map(async caption => {
        const figure = document.createElement('figure')
        figure.style.margin = '0'
        const image = document.createElement('img')
        image.src = pixel
        image.style.cssText = 'display:block;width:100%;height:auto'
        await image.decode()
        const label = document.createElement('figcaption')
        label.textContent = caption
        label.style.height = '23px'
        figure.append(image, label)
        return figure
      }))
      if (mounted) document.body.append(host)
      const carousel = new Carousel(host, figures.map(content => ({ content: () => content })), { loop, transitionDuration: 0 })
      let invalidOptionsRejected = false
      try { carousel.update([]) } catch (error) { invalidOptionsRejected = error instanceof TypeError }
      if (!mounted) document.body.append(host)
      const settle = async () => {
        for (let count = 0; count < 6; count++) await new Promise(requestAnimationFrame)
      }
      const snapshot = () => ({
        viewportWidth: host.querySelector('.carousel__viewport').offsetWidth,
        viewportHeight: host.querySelector('.carousel__viewport').offsetHeight,
        slideWidths: [...host.querySelectorAll('.carousel__slide')].map(slide => slide.offsetWidth),
        slideHeights: [...host.querySelectorAll('.carousel__slide')].map(slide => slide.offsetHeight),
        index: carousel.getIndex(),
      })
      await settle()
      const attached = snapshot()
      carousel.goTo(1)
      host.style.width = '320px'
      await settle()
      const resized = snapshot()
      figures[1].querySelector('figcaption').style.height = '47px'
      await settle()
      const grown = snapshot()
      carousel.destroy()
      await settle()
      return { attached, resized, grown, invalidOptionsRejected, childrenAfterDestroy: host.childElementCount, errors: window.resizeErrors }
    }, { mounted, loop })
    expect(result.attached.viewportWidth).toBe(640)
    expect(result.attached.slideWidths).toEqual([640, 640])
    expect(result.resized.viewportWidth).toBe(320)
    expect(result.resized.slideWidths).toEqual([320, 320])
    expect(result.attached.viewportHeight - result.resized.viewportHeight).toBe(320)
    expect(result.resized.viewportHeight).toBe(Math.max(...result.resized.slideHeights))
    expect(result.resized.index).toBe(1)
    expect(result.grown.viewportHeight - result.resized.viewportHeight).toBe(24)
    expect(result.grown.viewportHeight).toBe(Math.max(...result.grown.slideHeights))
    expect(result.grown.index).toBe(1)
    expect(result.childrenAfterDestroy).toBe(0)
    expect(result.invalidOptionsRejected).toBe(true)
    expect(result.errors).toEqual([])
    expect(pageErrors).toEqual([])
  })
}

test('custom loop height contains a visible narrow copy, follows its resize and retires its generation', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.route('**/__copy_height__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
      <style>
        #copy-height-host .carousel__slide[data-carousel-copy="1"][data-index="0"] article {
          min-height: var(--first-copy-height, 0px);
        }
        #copy-height-host .carousel__slide[data-carousel-copy="2"] article { min-height: 1200px; }
      </style></head><body></body></html>`,
  }))
  await page.goto('/__copy_height__')
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('section')
    host.id = 'copy-height-host'
    host.style.width = '360px'
    document.body.append(host)
    const card = id => ({
      id,
      content: () => {
        const element = document.createElement('article')
        element.style.cssText = 'font:16px/20px monospace;overflow-wrap:anywhere;white-space:normal;margin:0;padding:0'
        element.textContent = (id + ' sample ').repeat(9)
        return element
      },
    })
    const geometry = {
      name: 'copy-height-geometry',
      measure({ slides, viewportSize }) {
        const size = viewportSize / 2.5
        return { slides: slides.map((_, index) => ({ offset: index * size, size })) }
      },
    }
    const layout = {
      name: 'narrow-copies',
      visibleSlides: 2.5,
      render({ slides }) {
        return slides.map(slot => ({
          offset: slot.offset, size: slot.isCopy ? slot.size / 2 : slot.size, progress: slot.progress,
        }))
      },
    }
    const carousel = new Carousel(host, [card('alpha'), card('bravo')], {
      loop: true, slidesPerView: 2.5, gap: 0, geometry, layout, transitionDuration: 0,
    })
    const settle = async () => { for (let count = 0; count < 10; count++) await new Promise(requestAnimationFrame) }
    const copy = index => host.querySelector(`.carousel__slide[data-carousel-copy="1"][data-index="${index}"]`)
    const snapshot = () => {
      const area = host.querySelector('.carousel__viewport').getBoundingClientRect()
      const slots = [...host.querySelectorAll('.carousel__slide')].map(element => {
        const bounds = element.getBoundingClientRect()
        return {
          index: Number(element.dataset.index), copy: Number(element.dataset.carouselCopy ?? 0),
          width: bounds.width, height: bounds.height,
          visible: bounds.right > area.left + .1 && bounds.left < area.right - .1,
          clipped: bounds.bottom > area.bottom + .1,
        }
      })
      return { index: carousel.getIndex(), height: area.height, slots }
    }
    try {
      await settle()
      const initial = snapshot()
      host.style.setProperty('--first-copy-height', '600.25px')
      await settle()
      const grown = snapshot()
      host.style.setProperty('--first-copy-height', '600.375px')
      await settle()
      const fractionallyGrown = snapshot()
      carousel.goTo(1)
      await settle()
      const shifted = snapshot()
      host.style.setProperty('--first-copy-height', '0px')
      await settle()
      const shrunk = snapshot()
      const old = copy(0)
      host.style.width = '280px'
      await settle()
      const resized = snapshot()
      const replaced = copy(0) !== old && !old.isConnected
      host.style.setProperty('--first-copy-height', '900px')
      await settle()
      const retired = snapshot()
      return { initial, grown, fractionallyGrown, shifted, shrunk, resized, retired, replaced }
    } finally { carousel.destroy(); host.remove() }
  })
  const assertContained = frame => {
    expect(frame.slots.some(slot => slot.copy > 0 && slot.visible)).toBe(true)
    expect(frame.slots.filter(slot => slot.visible).every(slot => !slot.clipped)).toBe(true)
    expect(frame.height).toBeLessThan(1200)
  }
  assertContained(result.initial)
  expect(result.initial.height).toBe(Math.max(...result.initial.slots.filter(slot => slot.visible).map(slot => slot.height)))
  expect(result.grown.height).toBe(600.25)
  assertContained(result.grown)
  expect(result.fractionallyGrown.height).toBe(600.375)
  assertContained(result.fractionallyGrown)
  expect(result.shifted.index).toBe(1)
  expect(result.shifted.height).toBe(600.375)
  assertContained(result.shifted)
  expect(result.shrunk.height).toBeLessThan(600)
  assertContained(result.shrunk)
  expect(result.replaced).toBe(true)
  expect(result.resized.index).toBe(1)
  assertContained(result.resized)
  expect(result.retired.height).toBe(result.resized.height)
  assertContained(result.retired)
  expect(pageErrors).toEqual([])
})

test('ordinary loop and finite custom layout keep original-driven shrink behavior', async ({ page }) => {
  await page.route('**/__height_control__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
      </head><body></body></html>`,
  }))
  await page.goto('/__height_control__')
  const results = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const results = []
    for (const loop of [true, false]) {
      const host = document.createElement('section')
      host.style.width = '360px'
      document.body.append(host)
      const cards = [160, 120].map(height => {
        const element = document.createElement('article')
        element.style.height = height + 'px'
        return element
      })
      const carousel = new Carousel(host, cards.map(content => ({ content: () => content })), {
        loop, slidesPerView: 2.5, gap: 0, transitionDuration: 0,
        ...(loop ? {} : { layout: { name: 'finite-custom', render: ({ slides }) => slides } }),
      })
      const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame) }
      try {
        await settle()
        const viewport = host.querySelector('.carousel__viewport')
        const before = viewport.offsetHeight
        cards[0].style.height = '60px'
        cards[1].style.height = '80px'
        await settle()
        results.push({ loop, before, after: viewport.offsetHeight })
      } finally { carousel.destroy(); host.remove() }
    }
    return results
  })
  expect(results).toEqual([{ loop: true, before: 160, after: 80 }, { loop: false, before: 160, after: 80 }])
})

for (const deviceScaleFactor of [1, 4]) {
  test(`fractional horizontal track height follows real slide boxes at DPR ${deviceScaleFactor}`, async ({ browser, baseURL }) => {
    test.setTimeout(30000)
    const page = await browser.newPage({ baseURL, deviceScaleFactor, viewport: { width: 800, height: 600 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/__fractional_height__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
        <style>body{margin:0}</style></head><body></body></html>` }))
      await page.goto('/__fractional_height__')
      const frames = await page.evaluate(async () => {
        const { Carousel } = await import('/src/index.js')
        const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame) }
        const frames = []
        for (const variant of ['finite-standard', 'loop-standard', 'finite-custom', 'loop-custom', 'expand', 'geometry']) {
          for (const scale of [1, .75]) {
            const host = document.createElement('section')
            host.style.cssText = `width:320px;transform:scale(${scale});transform-origin:top left`
            document.body.append(host)
            const cards = [100.25, 99.75, 100.125].map(height => {
              const element = document.createElement('article')
              element.style.cssText = `height:${height}px;background:red`
              return element
            })
            const options = { loop: variant.startsWith('loop'), slidesPerView: 1, gap: 0, transitionDuration: 0 }
            if (variant.includes('custom')) options.layout = { name: 'identity', render: ({ slides }) => slides }
            if (variant === 'expand') {
              options.layout = 'expand'
              host.style.setProperty('--carousel-expand-height', '100.25px')
            }
            if (variant === 'geometry') options.geometry = { name: 'fractional-height', measure: ({ slides, viewportSize }) => ({
              slides: slides.map((_, index) => ({ offset: index * viewportSize, size: viewportSize })),
            }) }
            const carousel = new Carousel(host, cards.map(content => ({ content: () => content })), options)
            const originals = [...host.querySelectorAll('.carousel__slide:not([data-carousel-copy])')]
            // Exercise a different supported box model without using transformed
            // rects as CSS height inputs. Borders and padding remain in the box.
            if (variant === 'finite-custom') for (const slide of originals) {
              slide.style.boxSizing = 'content-box'
              slide.style.padding = '.125px 0 .25px'
              slide.style.borderBlock = '1px solid red'
            }
            const setHeight = value => {
              if (variant === 'expand') host.style.setProperty('--carousel-expand-height', value + 'px')
              else cards[0].style.height = value + 'px'
            }
            const snapshot = phase => {
              const area = host.querySelector('.carousel__viewport').getBoundingClientRect()
              const boxes = originals.map(element => element.getBoundingClientRect())
              const tallest = Math.max(...boxes.map(box => box.height))
              const selected = boxes[0]
              const hit = document.elementFromPoint(selected.left + 5, selected.bottom - .0625 * scale)
              frames.push({ variant, scale, phase, viewport: area.height, tallest, index: carousel.getIndex(),
                selectedHit: originals[0].contains(hit), selectedTallest: Math.abs(selected.height - tallest) < .001 })
            }
            try {
              await settle(); snapshot('initial')
              setHeight(100.375); await settle(); snapshot('grow')
              setHeight(99.625); await settle(); snapshot('shrink')
              if (variant === 'finite-custom') {
                // Different padding, same content-box size and rounded height.
                for (const slide of originals) slide.style.paddingBottom = '.375px'
                await settle(); snapshot('padding-resize')
              }
            } finally { carousel.destroy(); host.remove() }
          }
        }
        return frames
      })
      expect(frames).toHaveLength(38)
      for (const frame of frames) {
        expect(frame.viewport, JSON.stringify(frame)).toBeCloseTo(frame.tallest, 3)
        expect(frame.index).toBe(0)
        if (frame.selectedTallest && frame.variant !== 'expand') expect(frame.selectedHit, JSON.stringify(frame)).toBe(true)
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

for (const deviceScaleFactor of [1, 4]) {
  test(`horizontal fade preserves its fractional track height at DPR ${deviceScaleFactor}`, async ({ browser, baseURL }) => {
    test.setTimeout(30000)
    const page = await browser.newPage({ baseURL, deviceScaleFactor, viewport: { width: 800, height: 600 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/__fade_fractional_height__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
        <style>body{margin:0}</style>` }))
      await page.goto('/__fade_fractional_height__')
      const scenes = await page.evaluate(async () => {
        const { Carousel } = await import('/src/index.js')
        const settle = async () => { for (let count = 0; count < 5; count++) await new Promise(requestAnimationFrame) }
        const scenes = []
        for (const variant of ['finite', 'loop', 'custom', 'vertical']) {
          for (const scale of [1, .75]) for (const boxSizing of ['content-box', 'border-box']) {
            const host = document.createElement('section')
            host.style.cssText = `width:320px;transform:scale(${scale});transform-origin:top left`
            document.body.append(host)
            const cards = Array.from({ length: 3 }, () => {
              const card = document.createElement('article')
              card.style.cssText = 'height:100.25px;background:red'
              return card
            })
            const carousel = new Carousel(host, cards.map(content => ({ content: () => content })), {
              loop: variant === 'loop', transition: 'fade', transitionDuration: 120, gap: 0,
              ...(variant === 'vertical' ? { orientation: 'vertical', viewportHeight: 140 } : {}),
              ...(variant === 'custom' ? { geometry: { name: 'fractional-fade-geometry', measure: ({ slides, viewportSize }) => ({
                slides: slides.map((_, index) => ({ offset: index * viewportSize, size: viewportSize })),
              }) } } : {}),
            })
            const track = host.querySelector('.carousel__track')
            const viewport = host.querySelector('.carousel__viewport')
            track.style.boxSizing = boxSizing
            const snapshot = () => {
              const area = viewport.getBoundingClientRect()
              const selected = carousel.getSlideElement(carousel.getIndex()).getBoundingClientRect()
              const hit = document.elementFromPoint(selected.left + 5, selected.bottom - .0625 * scale)
              return { viewport: area.height, track: track.getBoundingClientRect().height, slide: selected.height,
                height: track.style.height, index: carousel.getIndex(), phase: carousel.getRenderState().phase,
                hit: !!hit?.closest('.carousel__slide') && host.contains(hit) }
            }
            const setHeight = value => { for (const card of cards) card.style.height = value + 'px' }
            try {
              await settle()
              const initial = snapshot()
              const end = new Promise(resolve => carousel.once('transition:end', resolve))
              carousel.next()
              const started = snapshot()
              await end
              const completed = snapshot()
              setHeight(100.375); await settle()
              const grown = snapshot()
              carousel.prev()
              const interrupted = snapshot()
              carousel.update({ gap: 1 }); await settle()
              const cancelled = snapshot()
              setHeight(99.625); await settle()
              const shrunk = snapshot()
              scenes.push({ variant, scale, boxSizing, initial, started, completed, grown, interrupted, cancelled, shrunk })
            } finally { carousel.destroy(); host.remove() }
          }
        }
        return scenes
      })
      expect(scenes).toHaveLength(16)
      for (const scene of scenes) {
        const { variant, scale, initial, started, completed, grown, interrupted, cancelled, shrunk } = scene
        const fixed = variant === 'vertical'
        for (const [frame, height] of [
          [initial, 100.25], [started, 100.25], [completed, 100.25],
          [grown, 100.375], [interrupted, 100.375], [cancelled, 100.375], [shrunk, 99.625],
        ]) {
          expect(frame.viewport, JSON.stringify(scene)).toBeCloseTo((fixed ? 140 : height) * scale, 3)
          expect(frame.track, JSON.stringify(scene)).toBeCloseTo(frame.viewport, 3)
          expect(frame.slide, JSON.stringify(scene)).toBeCloseTo(frame.viewport, 3)
          expect(frame.hit, JSON.stringify(scene)).toBe(true)
        }
        expect(initial.phase).toBe('idle')
        expect(started.phase).toBe('animation')
        expect(completed.phase).toBe('idle')
        expect(completed.index).toBe(1)
        expect(completed.height).toBe(initial.height)
        expect(interrupted.phase).toBe('animation')
        expect(cancelled.phase).toBe('idle')
        expect(cancelled.height).toBe(grown.height)
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

test('horizontal fade freezes the CSS height rather than adding the track border and padding twice', async ({ page }) => {
  await page.route('**/__fade_track_box__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <link rel="stylesheet" href="/styles/carousel.css">
    <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>` }))
  await page.goto('/__fade_track_box__')
  const results = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const results = []
    for (const boxSizing of ['content-box', 'border-box']) {
      const host = document.createElement('section')
      host.style.width = '320px'
      document.body.append(host)
      const carousel = new Carousel(host, [1, 2, 3].map(() => ({ content: '<article style="height:100.25px">Card</article>' })), {
        transition: 'fade', transitionDuration: 120,
      })
      const track = host.querySelector('.carousel__track')
      track.style.cssText += `;box-sizing:${boxSizing};padding:2px 0 3px;border-block:1px solid black`
      const read = () => ({ height: track.getBoundingClientRect().height, used: getComputedStyle(track).height,
        inline: track.style.height, priority: track.style.getPropertyPriority('height') })
      try {
        const before = read()
        const end = new Promise(resolve => carousel.once('transition:end', resolve))
        carousel.next()
        const during = read()
        await end
        const after = read()
        results.push({ boxSizing, before, during, after })
      } finally { carousel.destroy(); host.remove() }
    }
    return results
  })
  for (const { before, during, after } of results) {
    expect(before.height).toBe(107.25)
    expect(during.height).toBe(before.height)
    expect(during.used).toBe(before.used)
    expect(after).toEqual(before)
  }
})
