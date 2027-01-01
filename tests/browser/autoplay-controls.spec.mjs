import { test, expect } from '@playwright/test'

const pageErrors = new WeakMap()

test.beforeEach(async ({ page }) => {
  const errors = []
  pageErrors.set(page, errors)
  page.on('pageerror', error => errors.push(error.message))
  // Stop the clock before navigation so a slow load cannot pass the target.
  await page.clock.install({ time: new Date('2025-12-31T23:59:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  await page.route('**/__autoplay_controls__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><head>
      <style>body{margin:0;padding:24px}#controls-host{width:540px;max-width:100%}#controls-host article{height:180px;padding:24px;box-sizing:border-box;background:#def}#outside-control{margin-top:32px}</style>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>
    </head><body><div id="controls-host"></div><button id="outside-control">Outside carousel</button></body></html>`,
  }))
  await page.goto('/__autoplay_controls__')
})

test.afterEach(async ({ page }) => {
  await page.evaluate(() => window.controlsFixture?.carousel.destroy())
  expect(pageErrors.get(page)).toEqual([])
})

async function mount(page, model = {}) {
  await page.evaluate(async model => {
    const { Carousel, createAutoplay, createControls, createSwipe, createKeyboard } = await import('/src/index.js')
    const autoplay = model.autoplay === false ? null : createAutoplay({ interval: 1000, ...model.autoplay })
    const controls = createControls(model.controls)
    const presentation = model.autoplayFirst ? [autoplay, controls] : [controls, autoplay]
    const swipe = model.swipe === false ? [] : [createSwipe({ mouse: true })]
    const plugins = model.swipeFirst ? [...swipe, ...presentation.filter(Boolean)] : [...presentation.filter(Boolean), ...swipe]
    const host = document.querySelector('#controls-host')
    const carousel = new Carousel(host, Array.from({ length: model.count ?? 7 }, (_, index) => ({
      content: `<article><strong>Slide ${index + 1}</strong><label> Caption <input aria-label="Caption ${index + 1}" value="Read this slide"></label></article>`,
    })), {
      loop: true,
      transitionDuration: 0,
      ...model.options,
      plugins: [...plugins, createKeyboard()],
    })
    window.controlsFixture = { carousel, autoplay, controls, host }
  }, model)
}

const readState = page => page.evaluate(() => ({
  ...window.controlsFixture.autoplay.getState(),
  index: window.controlsFixture.carousel.getIndex(),
}))

for (const order of ['no-swipe', 'autoplay-first', 'swipe-first']) {
  test(`pointer release does not count transition or snapback time with ${order}`, async ({ page }) => {
    // Playwright's clock delivers animation frames at multiples of 16 ms.
    // Align the end of the snapback before mounting so the 610 ms check
    // always includes its last frame, regardless of navigation timing.
    const releaseAt = 1050
    const duration = 600
    const start = await page.evaluate(() => performance.now())
    await page.clock.runFor((16 - (start + releaseAt + duration) % 16) % 16)
    await mount(page, {
      swipe: order !== 'no-swipe', swipeFirst: order === 'swipe-first',
      autoplay: { pauseOnHover: false, pauseOnFocus: false, pauseOnInteraction: false },
      options: { transitionDuration: duration },
    })
    await page.clock.runFor(releaseAt)
    expect(await readState(page)).toMatchObject({ paused: true, running: false, remaining: 1000 })
    const phase = await page.evaluate(() => {
      const viewport = document.querySelector('#controls-host .carousel__viewport')
      const pointer = { pointerId: 51, button: 0, pointerType: 'mouse', isPrimary: true, bubbles: true, clientX: 300, clientY: 100 }
      viewport.dispatchEvent(new PointerEvent('pointerdown', pointer))
      window.dispatchEvent(new PointerEvent('pointerup', pointer))
      return window.controlsFixture.carousel.getRenderState().phase
    })
    expect(phase).toBe('animation')
    expect(await readState(page)).toMatchObject({ paused: true, running: false, remaining: 1000 })
    const beforeSettlement = order === 'no-swipe' ? 1000 + duration - releaseAt - 1 : duration - 1
    await page.clock.runFor(beforeSettlement)
    expect(await readState(page)).toMatchObject({ paused: true, running: false, remaining: 1000 })
    await page.clock.runFor(610 - beforeSettlement)
    expect(await page.evaluate(() => window.controlsFixture.carousel.getRenderState().phase)).toBe('idle')
    const settled = await readState(page)
    expect(settled.running).toBe(true)
    expect(settled.remaining).toBeGreaterThan(900)
    expect(settled.remaining).toBeLessThanOrEqual(1000)
  })
}

test('installing autoplay during navigation starts a full interval after settlement', async ({ page }) => {
  await mount(page, { autoplay: false, swipe: false, options: { transitionDuration: 600 } })
  await page.evaluate(() => window.controlsFixture.carousel.next())
  await page.clock.runFor(100)
  await page.evaluate(async () => {
    const { createAutoplay } = await import('/src/index.js')
    const fixture = window.controlsFixture
    fixture.autoplay = createAutoplay({ interval: 1000, pauseOnHover: false, pauseOnFocus: false })
    fixture.carousel.use(fixture.autoplay)
  })
  expect(await page.evaluate(() => window.controlsFixture.carousel.getRenderState().phase)).toBe('animation')
  expect(await readState(page)).toMatchObject({ active: true, paused: true, running: false, remaining: 1000 })
  await page.clock.runFor(520)
  expect(await page.evaluate(() => window.controlsFixture.carousel.getRenderState().phase)).toBe('idle')
  const settled = await readState(page)
  expect(settled.running).toBe(true)
  expect(settled.remaining).toBeGreaterThan(950)
  expect(settled.remaining).toBeLessThanOrEqual(1000)
})

for (const settlement of ['cancellation', 'snapback']) {
  test(`autoplay resumes after standalone plugin ${settlement} without a render subscriber`, async ({ page }) => {
    await mount(page, { swipe: false, controls: { progress: false },
      autoplay: { pauseOnHover: false, pauseOnFocus: false, pauseOnInteraction: false },
      options: { transitionDuration: 600 },
    })
    await page.evaluate(() => {
      const fixture = window.controlsFixture
      fixture.idleEvents = []
      fixture.carousel.use({ name: 'custom-gesture', install(context) {
        fixture.gesture = context
        context.on('motion:idle', event => fixture.idleEvents.push(event.reason))
      } })
      fixture.carousel.next()
    })
    await page.clock.runFor(100)
    expect(await readState(page)).toMatchObject({ active: true, paused: true, running: false, remaining: 1000 })
    await page.evaluate(settlement => {
      const { gesture } = window.controlsFixture
      gesture.stopAnimation()
      if (settlement === 'snapback') gesture.snapBack(0)
    }, settlement)
    if (settlement === 'snapback') {
      expect(await page.evaluate(() => window.controlsFixture.carousel.getRenderState().phase)).toBe('animation')
      expect(await readState(page)).toMatchObject({ paused: true, running: false, remaining: 1000 })
      // Leave room for the first animation frame after the 600ms duration.
      await page.clock.runFor(640)
    }
    expect(await page.evaluate(() => window.controlsFixture.carousel.getRenderState().phase)).toBe('idle')
    expect(await readState(page)).toMatchObject({ active: true, paused: false, running: true })
    const remaining = (await readState(page)).remaining
    expect(remaining).toBeGreaterThan(950)
    expect(remaining).toBeLessThanOrEqual(1000)
    expect(await page.evaluate(() => window.controlsFixture.idleEvents)).toEqual([
      settlement === 'cancellation' ? 'cancel' : 'complete',
    ])
  })
}

test('autoplay circle freezes on hover and resumes the same remaining display time', async ({ page }) => {
  await mount(page)
  const progress = page.getByRole('progressbar', { name: 'Time elapsed on this slide' })
  await page.clock.runFor(250)
  expect(await readState(page)).toMatchObject({ index: 0, remaining: 750, progress: 0.25, running: true })
  await expect(progress).toHaveAttribute('aria-valuenow', /2[3-5]/)
  await page.locator('#controls-host').hover({ position: { x: 10, y: 10 } })
  await page.clock.runFor(2000)
  expect(await readState(page)).toMatchObject({ index: 0, remaining: 750, progress: 0.25, paused: true, running: false })
  await expect(progress).toHaveAttribute('aria-valuenow', '25')
  await page.mouse.move(1100, 700)
  await page.clock.runFor(749)
  expect((await readState(page)).index).toBe(0)
  await page.clock.runFor(1)
  expect(await readState(page)).toMatchObject({ index: 1, remaining: 1000, progress: 0, running: true })
  await expect(page.locator('.carousel__counter')).toHaveText('2 / 7')
})

test('overlay Play/Pause handles native pointer and focus without restarting on Pause', async ({ page }) => {
  await mount(page, { controls: { position: 'overlay' } })
  await page.clock.runFor(250)
  await page.getByRole('button', { name: 'Pause autoplay' }).click()
  expect(await readState(page)).toMatchObject({ index: 0, active: false, running: false, remaining: 750 })
  await page.clock.runFor(3000)
  expect((await readState(page)).remaining).toBe(750)
  await page.getByRole('button', { name: 'Play autoplay' }).click()
  expect(await readState(page)).toMatchObject({ active: true, running: true, remaining: 750 })
  await page.clock.runFor(749)
  expect((await readState(page)).index).toBe(0)
  await page.clock.runFor(1)
  expect((await readState(page)).index).toBe(1)
  await page.getByRole('button', { name: 'Pause autoplay' }).click()
  expect((await readState(page)).active).toBe(false)
})

test('Play works from keyboard focus and moving focus into a slide pauses safely', async ({ page }) => {
  await mount(page, { autoplay: { pauseOnHover: false } })
  const pause = page.getByRole('button', { name: 'Pause autoplay' })
  await pause.focus()
  await page.keyboard.press('Enter')
  expect((await readState(page)).active).toBe(false)
  await page.keyboard.press('Enter')
  expect((await readState(page)).running).toBe(true)
  await page.clock.runFor(300)
  await page.getByRole('textbox', { name: 'Caption 1', exact: true }).focus()
  expect((await readState(page)).paused).toBe(true)
  await page.keyboard.press('Home')
  await page.keyboard.insertText('Edited ')
  await page.clock.runFor(2500)
  expect(await readState(page)).toMatchObject({ index: 0, remaining: 700 })
  await expect(page.getByRole('textbox', { name: 'Caption 1', exact: true })).toHaveValue('Edited Read this slide')
  await page.locator('#outside-control').focus()
  await page.clock.runFor(700)
  expect((await readState(page)).index).toBe(1)
})

test('counter works without autoplay and counts source slides in a fractional vertical loop', async ({ page }) => {
  await mount(page, { autoplay: false, count: 3, options: { orientation: 'vertical', viewportHeight: 420, slidesPerView: 2.25 } })
  const counter = page.locator('.carousel__counter')
  await expect(counter).toHaveText('1 / 3')
  await expect(page.locator('.carousel__play-pause')).toBeHidden()
  await expect(page.locator('.carousel__autoplay-progress')).toBeHidden()
  await page.evaluate(() => window.controlsFixture.carousel.goTo(2))
  await expect(counter).toHaveText('3 / 3')
  await page.evaluate(() => window.controlsFixture.carousel.addSlide({ content: 'Fourth' }))
  await expect(counter).toHaveText('3 / 4')
  await page.evaluate(() => {
    const carousel = window.controlsFixture.carousel
    while (carousel.getSlides().length) carousel.removeSlide(0)
  })
  await expect(counter).toHaveText('0 / 0')
})

test('controls update visibility, placement, circular/bar presentation and inherited theme live', async ({ page }) => {
  await mount(page, { autoplay: false })
  await page.evaluate(async () => {
    const { createAutoplay } = await import('/src/index.js')
    const fixture = window.controlsFixture
    fixture.autoplay = createAutoplay({ interval: 1000, pauseOnHover: false, pauseOnFocus: false })
    fixture.carousel.use(fixture.autoplay)
    fixture.host.style.cssText += ';--carousel-play-size:52px;--carousel-play-color:rgb(12,34,56);--carousel-progress-size:44px;--carousel-progress-color:rgb(65,43,21);--carousel-progress-stroke:5;--carousel-counter-size:20px;--carousel-counter-color:rgb(98,76,54)'
  })
  await expect(page.getByRole('button', { name: 'Pause autoplay' })).toBeVisible()
  const styled = await page.evaluate(() => {
    const read = selector => getComputedStyle(document.querySelector(selector))
    return {
      buttonWidth: read('.carousel__play-pause').width,
      buttonColor: read('.carousel__play-pause').color,
      progressWidth: read('.carousel__autoplay-progress').width,
      progressColor: read('.carousel__autoplay-progress').color,
      stroke: read('.carousel__progress-ring').strokeWidth,
      counterSize: read('.carousel__counter').fontSize,
      counterColor: read('.carousel__counter').color,
    }
  })
  expect(styled).toEqual({ buttonWidth: '52px', buttonColor: 'rgb(12, 34, 56)', progressWidth: '44px', progressColor: 'rgb(65, 43, 21)', stroke: '5px', counterSize: '20px', counterColor: 'rgb(98, 76, 54)' })
  await page.evaluate(() => window.controlsFixture.controls.update({ playPause: false, progress: false, counter: false }))
  await expect(page.locator('.carousel__controls')).toBeHidden()
  await page.evaluate(() => window.controlsFixture.controls.update({ playPause: true, progress: 'bar', counter: true, position: 'overlay', labels: { play: 'Продолжить', pause: 'Пауза', counter: 'Слайд' } }))
  await expect(page.getByRole('button', { name: 'Пауза' })).toBeVisible()
  await expect(page.locator('.carousel__viewport > .carousel__controls')).toBeVisible()
  await expect(page.locator('.carousel__autoplay-progress--bar')).toBeVisible()
  await page.clock.runFor(250)
  const width = await page.evaluate(() => {
    const bar = document.querySelector('.carousel__autoplay-progress--bar')
    return bar.firstElementChild.getBoundingClientRect().width / bar.getBoundingClientRect().width
  })
  expect(width).toBeGreaterThan(0.22)
  expect(width).toBeLessThanOrEqual(0.25)
  await expect(page.locator('.carousel__counter')).toHaveAttribute('aria-label', 'Слайд 1 / 7')
})

test('autoplay progress excludes slide transition time and starts a new display interval on completion', async ({ page }) => {
  await mount(page, { autoplayFirst: true, autoplay: { pauseOnHover: false, pauseOnFocus: false, pauseOnInteraction: false }, options: { transitionDuration: 300 } })
  await page.clock.runFor(1000)
  expect(await readState(page)).toMatchObject({ active: true, paused: true, running: false, progress: 0, remaining: 1000 })
  await page.clock.runFor(200)
  expect((await readState(page)).running).toBe(false)
  await page.clock.runFor(200)
  const state = await readState(page)
  expect(state).toMatchObject({ index: 1, running: true, paused: false })
  expect(state.remaining).toBeGreaterThanOrEqual(900)
  expect(state.remaining).toBeLessThanOrEqual(1000)
  await expect(page.locator('.carousel__counter')).toHaveText('2 / 7')
})

test('a slide stopping pointerup propagation cannot leave swipe or autoplay suspended', async ({ page }) => {
  await mount(page, {
    autoplay: { pauseOnInteraction: false, pauseOnHover: false, pauseOnFocus: false },
  })
  await page.evaluate(() => {
    const slide = document.querySelector('#controls-host article')
    const pointer = { pointerId: 7, button: 0, pointerType: 'mouse', isPrimary: true, bubbles: true, clientY: 100 }
    slide.addEventListener('pointerup', event => event.stopPropagation())
    for (const [type, clientX] of [['pointerdown', 320], ['pointermove', 120], ['pointerup', 120]]) {
      slide.dispatchEvent(new PointerEvent(type, { ...pointer, clientX }))
    }
  })
  await page.clock.runFor(32)
  expect(await readState(page)).toMatchObject({ running: true, paused: false, index: 1 })
})

test('same-count replacement resets autoplay but pure size and metadata changes keep the deadline', async ({ page }) => {
  await mount(page, { autoplay: { pauseOnHover: false, pauseOnFocus: false }, options: { transitionDuration: 0 } })
  await page.clock.runFor(600)
  expect((await readState(page)).remaining).toBe(400)
  await page.evaluate(() => {
    const { carousel } = window.controlsFixture
    carousel.update({ gap: 12 })
    carousel.updateSlide(0, { meta: { title: 'Edited title' } })
  })
  expect((await readState(page)).remaining).toBe(400)
  await page.evaluate(() => {
    const { carousel } = window.controlsFixture
    carousel.setSlides(Array.from({ length: 7 }, (_, index) => ({ id: index, content: 'New ' + index })))
  })
  expect((await readState(page)).remaining).toBe(1000)
  await page.clock.runFor(999)
  expect((await readState(page)).index).toBe(0)
  await page.clock.runFor(1)
  expect((await readState(page)).index).toBe(1)
})

test('formatter-triggered collection replacement leaves the latest counter and accessible label', async ({ page }) => {
  await mount(page, { autoplay: false, count: 3 })
  await page.evaluate(() => {
    const { carousel, controls } = window.controlsFixture
    let replaced = false
    controls.update({ formatCounter(current, total) {
      if (!replaced) {
        replaced = true
        carousel.setSlides(Array.from({ length: 5 }, (_, index) => ({ content: 'New ' + index })))
      }
      return `${current}/${total}`
    } })
  })
  const counter = page.locator('.carousel__counter')
  await expect(counter).toHaveText('1/5')
  await expect(counter).toHaveAttribute('aria-label', 'Slide 1 / 5')
})

for (const treeMode of ['light', 'open', 'closed']) for (const fallback of [false, true]) {
  test(`moving live autoplay controls retains keyboard focus and the countdown (${treeMode}, ${fallback ? 'fallback' : 'native'} move)`, async ({ page }) => {
    await page.evaluate(async ({ treeMode, fallback }) => {
      const { Carousel, createAutoplay, createControls } = await import('/src/index.js')
      const wrapper = document.querySelector('#controls-host')
      const tree = treeMode === 'light' ? wrapper : wrapper.attachShadow({ mode: treeMode })
      if (treeMode !== 'light') {
        const stylesheet = document.createElement('link')
        stylesheet.rel = 'stylesheet'
        stylesheet.href = '/styles/carousel.css'
        tree.appendChild(stylesheet)
      }
      const host = tree.appendChild(document.createElement('div'))
      host.style.width = '500px'
      const autoplay = createAutoplay({ interval: 1000, pauseOnHover: false, pauseOnFocus: true, pauseOnInteraction: false })
      const controls = createControls({ position: 'below' })
      const carousel = new Carousel(host, ['First', 'Second', 'Third'].map(content => ({ content })), {
        loop: true, transitionDuration: 0, plugins: [autoplay, controls],
      })
      const button = host.querySelector('.carousel__play-pause')
      const group = host.querySelector('.carousel__controls')
      const root = group.parentElement
      const viewport = host.querySelector('.carousel__viewport')
      if (fallback) for (const parent of [root, viewport]) Object.defineProperty(parent, 'moveBefore', { value: undefined })
      window.controlsFixture = { carousel, autoplay, controls, host, button, group, root, viewport }
    }, { treeMode, fallback })
    const inspect = () => page.evaluate(() => {
      const { carousel, autoplay, host, button, group, root, viewport } = window.controlsFixture
      return { same: host.querySelector('.carousel__play-pause') === button,
        focused: button.getRootNode().activeElement === button,
        outside: document.activeElement === document.querySelector('#outside-control'),
        position: group.parentElement === root ? 'below' : group.parentElement === viewport ? 'overlay' : 'unknown',
        index: carousel.getIndex(), ...autoplay.getState() }
    })
    await page.clock.runFor(250)
    await page.evaluate(() => window.controlsFixture.button.focus())
    const before = await inspect()
    expect(before).toMatchObject({ focused: true, same: true, position: 'below', active: true, paused: true, running: false, index: 0 })
    expect(before.remaining).toBeLessThan(1000)
    for (const position of ['overlay', 'below']) {
      await page.evaluate(position => window.controlsFixture.controls.update({ position }), position)
      expect(await inspect()).toMatchObject({ focused: true, same: true, position, active: true, paused: true,
        running: false, index: 0, remaining: before.remaining })
      await page.clock.runFor(1100)
      expect(await inspect()).toMatchObject({ focused: true, same: true, index: 0, remaining: before.remaining, paused: true, running: false })
    }
    if (fallback) {
      // A host can intentionally place focus elsewhere during native blur.
      // Reparenting must never pull it back to the carousel.
      await page.evaluate(() => {
        const { button, controls } = window.controlsFixture
        button.addEventListener('blur', () => document.querySelector('#outside-control').focus(), { once: true })
        controls.update({ position: 'overlay' })
      })
      expect(await inspect()).toMatchObject({ focused: false, outside: true, same: true, position: 'overlay', paused: false, running: true })
    } else await page.evaluate(() => document.querySelector('#outside-control').focus())
    await page.clock.runFor(before.remaining + 1)
    expect(await inspect()).toMatchObject({ focused: false, outside: true, index: 1, same: true })
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const loop of [false, true]) {
    for (const orientation of ['horizontal', 'vertical']) {
      test(`controls option snapshots keep nested partial updates: ${entry} loop=${loop} ${orientation}`, async ({ page }) => {
        const result = await page.evaluate(async ({ entry, loop, orientation }) => {
          const { Carousel, createControls } = await import(entry)
          const host = document.querySelector('#controls-host')
          const controls = createControls({ labels: { counter: 'Initial' } })
          const slides = ['A', 'B', 'C'].map(content => ({ content }))
          const carousel = new Carousel(host, slides, {
            loop, orientation, viewportHeight: 180, transitionDuration: 0, plugins: [controls],
          })
          window.controlsFixture = { carousel, controls, host }
          const counter = host.querySelector('.carousel__counter')
          const group = host.querySelector('.carousel__controls')
          const snapshot = () => ({
            hidden: counter.hidden,
            groupHidden: group.hidden,
            label: counter.getAttribute('aria-label'),
            text: counter.textContent,
            overlay: group.parentElement === host.querySelector('.carousel__viewport'),
          })

          controls.update({ counter: false, labels: { counter: 'Nested' } })
          controls.update({ position: 'overlay', formatCounter: (i, n) => `${i} of ${n}` })
          const plain = snapshot()

          controls.update({ counter: true, position: 'below', labels: { counter: 'Initial' }, formatCounter: undefined })
          let nested, reads = 0
          controls.update({
            get position() {
              reads++
              controls.update({ counter: false, labels: { counter: 'Nested' } })
              nested = snapshot()
              return 'overlay'
            },
            formatCounter: (i, n) => `${i} of ${n}`,
          })
          const reentrant = snapshot()

          let labelReads = 0
          controls.update({
            get labels() { return ++labelReads === 1 ? { counter: 'Snapshot' } : undefined },
          })
          const labels = snapshot()

          let entryReads = 0
          controls.update({
            labels: {
              get controls() {
                entryReads++
                controls.update({ labels: { counter: 'Latest' }, position: 'below' })
                return 'Group'
              },
            },
            counter: undefined,
            formatCounter: undefined,
          })
          const labelEntry = snapshot()
          const groupLabel = group.getAttribute('aria-label')
          controls.update({ counter: null, labels: { counter: undefined } })
          const afterReset = snapshot()
          return { plain, nested, reentrant, labels, labelEntry, groupLabel, afterReset, reads, labelReads, entryReads }
        }, { entry, loop, orientation })
        const expected = { hidden: true, groupHidden: true, label: 'Nested 1 / 3', text: '1 of 3', overlay: true }
        expect(result.plain).toEqual(expected)
        expect(result.nested).toEqual({ ...expected, text: '1 / 3', overlay: false })
        expect(result.reentrant).toEqual(expected)
        expect(result.labels).toEqual({ ...expected, label: 'Snapshot 1 / 3' })
        expect(result.labelEntry).toEqual({
          hidden: false, groupHidden: false, label: 'Latest 1 / 3', text: '1 / 3', overlay: false,
        })
        expect(result.afterReset).toEqual(result.labelEntry)
        expect(result.groupLabel).toBe('Group')
        expect([result.reads, result.labelReads, result.entryReads]).toEqual([1, 1, 1])
      })
    }
  }
}
