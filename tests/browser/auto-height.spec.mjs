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
      host.style.setProperty('--first-copy-height', '600px')
      await settle()
      const grown = snapshot()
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
      return { initial, grown, shifted, shrunk, resized, retired, replaced }
    } finally { carousel.destroy(); host.remove() }
  })
  const assertContained = frame => {
    expect(frame.slots.some(slot => slot.copy > 0 && slot.visible)).toBe(true)
    expect(frame.slots.filter(slot => slot.visible).every(slot => !slot.clipped)).toBe(true)
    expect(frame.height).toBeLessThan(1200)
  }
  assertContained(result.initial)
  expect(result.initial.height).toBe(Math.max(...result.initial.slots.filter(slot => slot.visible).map(slot => slot.height)))
  expect(result.grown.height).toBe(600)
  assertContained(result.grown)
  expect(result.shifted.index).toBe(1)
  expect(result.shifted.height).toBe(600)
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
