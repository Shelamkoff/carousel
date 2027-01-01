import { test, expect } from '@playwright/test'

async function mount(page, options = {}, count = 5) {
  await page.route('**/__expand__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
      </head><body><div id="host" style="width:700px"></div></body></html>`,
  }))
  await page.goto('/__expand__')
  await page.evaluate(async ({ options, count }) => {
    const { Carousel, createSwipe } = await import('/src/index.js')
    const inputs = []
    let context
    const slides = Array.from({ length: count }, (_, index) => ({
      content: () => {
        const card = document.createElement('article')
        card.className = 'carousel__expand-card'
        card.innerHTML = `<span class="carousel__expand-badge">STORY</span>
          <div class="carousel__expand-caption"><h3 class="carousel__expand-title">Story ${index + 1}</h3>
          <p class="carousel__expand-meta">Caption ${index + 1}</p></div>`
        const input = document.createElement('input')
        input.name = `item-${index}`
        input.value = `value-${index}`
        input.style.position = 'absolute'
        input.style.bottom = '12px'
        card.append(input)
        inputs.push(input)
        return card
      },
    }))
    const carousel = new Carousel(document.getElementById('host'), slides, {
      layout: 'expand', expandVisible: 2.5, expandRatio: 2.5, expandPeek: 32,
      gap: 18, loop: true, transitionDuration: 160,
      ...options,
      plugins: [createSwipe({ mouse: true }), { name: 'expand-probe', install(ctx) { context = ctx } }],
    })
    window.expandTest = { carousel, get context() { return context }, inputs }
  }, { options, count })
}

function snapshot() {
  const { context } = window.expandTest
  const slides = context.getSlideElements()
  const view = context.getViewport().getBoundingClientRect()
  const nodes = slides.slice(0, 3)
  return {
    rects: nodes.map(el => {
      const rect = el.getBoundingClientRect()
      const title = el.querySelector('.carousel__expand-title')
      const caption = el.querySelector('.carousel__expand-caption')
      return {
        x: rect.left - view.left, y: rect.top - view.top, width: rect.width, height: rect.height,
        focus: Number(el.style.getPropertyValue('--carousel-expand-focus')),
        size: parseFloat(getComputedStyle(title).fontSize),
        bottom: parseFloat(getComputedStyle(caption).bottom),
      }
    }),
    view: { width: view.width, height: view.height },
  }
}

test('expanded cards and captions interpolate continuously at a half-swipe', async ({ page }) => {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await mount(page)
  const result = await page.evaluate((source) => {
    const take = eval('(' + source + ')')
    const ctx = window.expandTest.context
    const initial = take()
    ctx.setPositionDrag(ctx.getStep() / 2)
    const middle = take()
    ctx.setPosition(0)
    const restored = take()
    return { initial, middle, restored }
  }, snapshot.toString())
  const [a, b] = result.initial.rects
  expect(a.width).toBeGreaterThan(b.width * 2)
  expect(a.focus).toBe(1)
  expect(b.focus).toBe(0)
  expect(a.x).toBeCloseTo(32, 1)
  const [midA, midB] = result.middle.rects
  expect(midA.width).toBeCloseTo(midB.width, 1)
  expect(midA.focus).toBeCloseTo(.5, 4)
  expect(midB.focus).toBeCloseTo(.5, 4)
  expect(midB.x - midA.x - midA.width).toBeCloseTo(18, 1)
  expect(midA.size).toBeLessThan(a.size)
  expect(midA.bottom).toBeLessThan(a.bottom)
  expect(result.restored.rects[0].width).toBeCloseTo(a.width, 1)
  expect(errors).toEqual([])
})

test('short loop uses inert copies and keeps live inputs during forward/backward navigation', async ({ page }) => {
  await mount(page, { transitionDuration: 90 }, 2)
  const result = await page.evaluate(async () => {
    const { carousel, context } = window.expandTest
    const originals = context.getSlideElements()
    const content = originals.map(el => el.firstChild)
    const input = originals[0].querySelector('input')
    input.value = 'typed value'
    const copies = context.getVisualElements().filter(el => 'carouselCopy' in el.dataset)
    const before = copies.map(el => ({ hidden: el.getAttribute('aria-hidden'), inert: el.inert }))
    for (const action of ['next', 'next', 'prev']) {
      const done = new Promise(resolve => carousel.once('transition:end', resolve))
      carousel[action]()
      await done
    }
    return {
      index: carousel.getIndex(), visualCount: context.getVisualElements().length,
      copies: before, value: input.value,
      preserved: originals.every((el, index) => el.firstChild === content[index]),
    }
  })
  expect(result.index).toBe(1)
  expect(result.visualCount).toBeGreaterThan(2)
  expect(result.copies.every(copy => copy.hidden === 'true' && copy.inert)).toBe(true)
  expect(result.value).toBe('typed value')
  expect(result.preserved).toBe(true)
})

test('expanded layout handles finite end, responsive resize and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mount(page, { loop: false, transitionDuration: 500 }, 3)
  const result = await page.evaluate(async source => {
    const take = eval('(' + source + ')')
    const { carousel, context } = window.expandTest
    carousel.goTo(2)
    const end = take()
    document.getElementById('host').style.width = '420px'
    await new Promise(resolve => setTimeout(resolve, 100))
    const resized = take()
    carousel.prev()
    const index = carousel.getIndex()
    return { end, resized, index }
  }, snapshot.toString())
  expect(result.index).toBe(1)
  expect(result.end.rects[2].width).toBeGreaterThan(result.end.rects[1].width)
  expect(result.end.rects[2].x + result.end.rects[2].width).toBeLessThanOrEqual(700)
  expect(result.resized.view.width).toBe(420)
  expect(result.resized.rects[2].width).toBeLessThan(result.end.rects[2].width)
})

test('expanded layout supports vertical cards and updates without changing the active index', async ({ page }) => {
  await mount(page, { orientation: 'vertical', viewportHeight: 430, startIndex: 2, transitionDuration: 0 })
  const result = await page.evaluate(source => {
    const take = eval('(' + source + ')')
    const { carousel } = window.expandTest
    const initial = take()
    carousel.update({ orientation: 'horizontal', expandRatio: 3 })
    return { initial, next: take(), index: carousel.getIndex() }
  }, snapshot.toString())
  expect(result.initial.rects[2].height).toBeGreaterThan(result.initial.rects[1].height)
  expect(result.initial.rects[2].width).toBeCloseTo(700, 1)
  expect(result.initial.view.height).toBe(430)
  expect(result.next.rects[2].width).toBeGreaterThan(result.next.rects[1].width)
  expect(result.index).toBe(2)
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) for (const orientation of ['horizontal', 'vertical']) {
  test(`expanded loop covers partial occurrences and resizes its copy capacity (${entry}, ${orientation})`, async ({ page }) => {
    await page.route('**/__expand_coverage__', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>` }))
    await page.goto('/__expand_coverage__')
    const result = await page.evaluate(async ({ entry, orientation }) => {
      const { Carousel } = await import(entry)
      const mount = (size, profile) => {
        const host = document.body.appendChild(document.createElement('main'))
        host.style.cssText = `width:${orientation === 'horizontal' ? size : 300}px;--carousel-expand-height:80px`
        let context
        const carousel = new Carousel(host, Array.from({ length: 4 }, (_, index) => ({
          id: index, content: () => { const input = document.createElement('input'); input.value = `item-${index}`; return input },
        })), { layout: 'expand', loop: true, gap: 0, transitionDuration: 0, orientation,
          ...(orientation === 'vertical' ? { viewportHeight: size } : {}), ...profile,
          plugins: [{ name: 'probe', install(ctx) { context = ctx } }],
        })
        const originals = carousel.getSlideElements()
        const inputs = originals.map(element => element.firstChild)
        inputs[0].value = 'retained edited state'
        const navigation = []
        carousel.on('slide:change', index => navigation.push(index))
        function inspect(phase) {
          context.setPositionDrag(context.getStep() * phase)
          const frame = carousel.getRenderState()
          const viewport = context.getViewport(), rect = viewport.getBoundingClientRect()
          const intervals = frame.slides.map(slot => {
            const box = slot.element.getBoundingClientRect()
            const offset = orientation === 'horizontal' ? box.left - rect.left : box.top - rect.top
            const size = orientation === 'horizontal' ? box.width : box.height
            return [Math.max(0, offset), Math.min(frame.viewportSize, offset + size)]
          }).filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0])
          let end = 0, discrepancy = 0
          for (const [left, right] of intervals) { discrepancy = Math.max(discrepancy, Math.abs(left - end)); end = right }
          discrepancy = Math.max(discrepancy, Math.abs(end - frame.viewportSize))
          return { discrepancy, size: frame.viewportSize, count: frame.slides.length,
            visibleOriginal2: frame.slides.find(slot => slot.index === 2 && !slot.isCopy)?.visible ?? 0,
            inert: frame.slides.filter(slot => slot.isCopy).every(slot => slot.element.inert && slot.element.getAttribute('aria-hidden') === 'true'),
            sameOwned: originals.every((element, index) => carousel.getSlideElement(index) === element && element.firstChild === inputs[index]),
            value: inputs[0].value, scroll: [viewport.scrollLeft, viewport.scrollTop], navigation: navigation.length,
          }
        }
        async function resize(size) {
          context.setPosition(0)
          if (orientation === 'horizontal') {
            const updated = new Promise(resolve => carousel.once('resize', resolve))
            host.style.width = `${size}px`
            await updated
          } else carousel.update({ viewportHeight: size })
        }
        return { inspect, resize, destroy() { carousel.destroy(); host.remove() } }
      }
      const profiles = [
        [700, { expandVisible: 3, expandRatio: 1, expandPeek: 175 }],
        [240, { expandVisible: 1, expandRatio: 4, expandPeek: 60 }],
        [1400, { expandVisible: 2.4, expandRatio: 2.5, expandPeek: 60 }],
      ]
      const frames = []
      for (let i = 0; i < profiles.length; i++) {
        const subject = mount(...profiles[i])
        try {
          frames.push({ profile: i, stage: 'initial', frames: [0, .1, .5, .9, .99, 1, 3.9].map(subject.inspect) })
          if (i === 2) {
            await subject.resize(240)
            frames.push({ profile: i, stage: 'narrow', frames: [0, .1, .5, .9, .99, 1, 3.9].map(subject.inspect) })
            await subject.resize(1400)
            frames.push({ profile: i, stage: 'wide', frames: [0, .1, .5, .9, .99, 1, 3.9].map(subject.inspect) })
          }
        } finally { subject.destroy() }
      }
      return frames
    }, { entry, orientation })
    for (const group of result) for (const frame of group.frames) {
      expect(frame.discrepancy, JSON.stringify({ group: group.profile, stage: group.stage, frame })).toBeLessThan(.05)
      expect(frame.inert && frame.sameOwned).toBe(true)
      expect(frame.value).toBe('retained edited state')
      expect(frame.scroll).toEqual([0, 0])
      expect(frame.navigation).toBe(0)
    }
    expect(result[1].frames[0].visibleOriginal2).toBeGreaterThan(0)
    expect(result.find(group => group.stage === 'narrow').frames[0].count).toBe(8)
    expect(result.find(group => group.stage === 'wide').frames[0].count).toBe(4)
  })
}
