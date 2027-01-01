import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/__plugin_geometry__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
  }))
  await page.goto('/__plugin_geometry__')
  await page.evaluate(async () => {
    window.carouselApi = await import('/src/index.js')
    window.makeHost = width => {
      const host = document.createElement('div')
      host.style.width = `${width}px`
      document.body.appendChild(host)
      return host
    }
    window.variableGeometry = {
      name: 'variable cards',
      measure({ slides }) {
        let offset = 0
        return { slides: slides.map(({ meta }) => {
          const measurement = { offset, size: meta.size }
          offset += meta.size
          return measurement
        }) }
      },
    }
    window.slidesFor = sizes => sizes.map((size, index) => ({
      id: String(index), content: `<article style="height:100px">Card ${index + 1}</article>`, meta: { size },
    }))
  })
})

for (const control of ['dot', 'thumb']) {
  test(control + ' retains keyboard focus and its target after a container resize', async ({ page }) => {
    await page.evaluate(() => {
      const { Carousel, createDots, createThumbnails } = window.carouselApi
      const host = window.makeHost(720)
      window.host = host
      window.instance = new Carousel(host, window.slidesFor([240, 240, 240]), {
        transitionDuration: 0, plugins: [createDots(), createThumbnails()],
      })
    })
    const button = page.locator('.carousel__' + control).nth(1)
    await button.focus()
    await page.evaluate(() => new Promise(resolve => {
      const off = window.instance.on('resize', () => {
        off()
        requestAnimationFrame(() => resolve())
      })
      window.host.style.width = '680px'
    }))
    expect(await button.evaluate(el => document.activeElement === el)).toBe(true)
    await page.keyboard.press('Enter')
    await expect(button).toHaveAttribute('aria-current', 'page')
    expect(await page.evaluate(() => window.instance.getIndex())).toBe(1)
    await page.evaluate(() => window.instance.destroy())
  })
}

for (const withId of [false, true]) {
  test(`thumbnail focus follows a moved slide ${withId ? 'with' : 'without'} an ID`, async ({ page }) => {
    await page.evaluate(withId => {
      const { Carousel, createThumbnails } = window.carouselApi
      const slides = ['A', 'B', 'C'].map(name => ({
        ...(withId ? { id: name } : {}),
        content: `<article>${name}</article>`, meta: { name },
      }))
      window.instance = new Carousel(window.makeHost(720), slides, {
        transitionDuration: 0, plugins: [createThumbnails()],
      })
    }, withId)
    const selected = () => page.evaluate(() => window.instance.getSlide().meta.name)
    await page.locator('.carousel__thumb').nth(1).focus()
    await page.keyboard.press('Enter')
    expect(await selected()).toBe('B')
    await page.evaluate(() => window.instance.goTo(0))
    expect(await selected()).toBe('A')
    await page.evaluate(() => window.instance.moveSlide(1, 0))
    await page.keyboard.press('Enter')
    expect(await selected()).toBe('B')
    await expect(page.locator('.carousel__thumb').first()).toBeFocused()
    await page.evaluate(() => window.instance.destroy())
  })
}

test('arrows, dots, autoplay and controls share custom physical page targets and bounds', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createArrows, createDots, createAutoplay, createControls } = window.carouselApi
    const host = window.makeHost(300)
    const autoplay = createAutoplay({ interval: 60000 })
    const carousel = new Carousel(host, window.slidesFor([80, 140, 160, 70, 150]), {
      geometry: window.variableGeometry, slidesPerScroll: 'auto', transitionDuration: 0,
      plugins: [createArrows(), createDots(), autoplay, createControls()],
    })
    try {
      await Promise.resolve()
      const previous = host.querySelector('.carousel__arrow--prev')
      const next = host.querySelector('.carousel__arrow--next')
      const play = host.querySelector('.carousel__play-pause')
      const dots = [...host.querySelectorAll('.carousel__dot')]
      const initial = { previous: previous.style.display, next: next.style.display,
        playing: autoplay.getState().running, disabled: play.disabled, dotCount: dots.length }
      next.click()
      const final = { index: carousel.getIndex(), position: carousel.getRenderState().position,
        last: carousel.getNavigationGeometry().lastIndex, previous: previous.style.display,
        next: next.style.display, playing: autoplay.getState().running,
        disabled: play.disabled, activePage: dots.findIndex(dot => dot.getAttribute('aria-current') === 'page') }
      dots[0].click()
      const firstPage = carousel.getIndex()
      dots[1].click()
      return { initial, final, firstPage, lastPage: carousel.getIndex() }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({
    initial: { previous: 'none', next: '', playing: true, disabled: false, dotCount: 2 },
    final: { index: 3, position: 300, last: 3, previous: '', next: 'none', playing: false, disabled: true, activePage: 1 },
    firstPage: 0, lastPage: 3,
  })
})

test('native pointer gestures use measured snaps, auto page policy and finite resistance', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { Carousel, createSwipe } = window.carouselApi
    const outcomes = []
    for (const slidesPerScroll of [1, 'auto']) {
      const host = window.makeHost(250)
      const carousel = new Carousel(host, window.slidesFor([50, 50, 400, 350]), {
        geometry: window.variableGeometry, slidesPerScroll, transitionDuration: 0,
        plugins: [createSwipe({ mouse: true, threshold: 10, resistance: 0.3 })],
      })
      try {
        const pointer = (type, x) => {
          const event = new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true,
            button: 0, clientX: x, clientY: 20, bubbles: true, cancelable: true })
          ;(type === 'pointerdown' ? host.querySelector('.carousel__viewport') : window).dispatchEvent(event)
        }
        pointer('pointerdown', 200)
        pointer('pointermove', slidesPerScroll === 'auto' ? 180 : 110)
        pointer('pointerup', slidesPerScroll === 'auto' ? 180 : 110)
        const selected = { index: carousel.getIndex(), position: carousel.getRenderState().position }
        carousel.goTo(0)
        pointer('pointerdown', 800)
        pointer('pointermove', 0)
        const resisted = carousel.getRenderState().position
        pointer('pointercancel', 0)
        outcomes.push({ slidesPerScroll, selected, resisted })
      } finally { carousel.destroy(); host.remove() }
    }
    return outcomes
  })
  expect(result).toEqual([
    { slidesPerScroll: 1, selected: { index: 2, position: 100 }, resisted: 590 },
    { slidesPerScroll: 'auto', selected: { index: 2, position: 100 }, resisted: 590 },
  ])
})

test('lazy preload materializes physical visible cards including partial forward loop copies', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { Carousel, createLazyLoad } = window.carouselApi
    const NativeObserver = window.IntersectionObserver
    // Keep this deterministic: the preload policy must work before an observer callback.
    window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }
    const outcomes = []
    try {
      for (const { width, sizes, loop, startIndex, expected } of [
        { width: 300, sizes: [100, 50, 100, 300, 75], loop: false, startIndex: 0, expected: [0, 1, 2, 3] },
        { width: 300, sizes: [100, 50, 100, 300, 75], loop: false, startIndex: 4, expected: [3, 4] },
        { width: 180, sizes: [80, 90, 70], loop: true, startIndex: 0, expected: [0, 1, 2] },
        { width: 400, sizes: [80, 90, 70], loop: true, startIndex: 0, expected: [0, 1, 2] },
      ]) {
        const host = window.makeHost(width)
        const rendered = []
        const slides = window.slidesFor(sizes).map((slide, index) => ({ ...slide, lazy: true, content: () => {
          rendered.push(index)
          const element = document.createElement('article')
          element.style.height = '100px'; element.textContent = String(index)
          return element
        } }))
        const carousel = new Carousel(host, slides, { geometry: window.variableGeometry,
          loop, startIndex, transitionDuration: 0, plugins: [createLazyLoad({ preload: 0 })] })
        try {
          const visible = carousel.getRenderState().slides.filter(slide => slide.offset < width && slide.offset + slide.size > 0)
          outcomes.push({ rendered, expected, visibleReady: visible.every(slide => slide.element.textContent !== '') })
        } finally { carousel.destroy(); host.remove() }
      }
      return outcomes
    } finally { window.IntersectionObserver = NativeObserver }
  })
  for (const outcome of result) {
    expect(outcome.rendered).toEqual(outcome.expected)
    expect(outcome.visibleReady).toBe(true)
  }
})

test('metadata and thumbnail updates retain thumbnail nodes, focus and the active animation', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { Carousel, createThumbnails } = window.carouselApi
    const host = window.makeHost(300)
    const image = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
    const carousel = new Carousel(host, window.slidesFor([100, 100, 100]).map((slide, index) => ({
      ...slide, thumb: `${image}#${index}`,
    })), { loop: true, transitionDuration: 1000, plugins: [createThumbnails()] })
    const changes = []
    let resizes = 0
    carousel.on('resize', () => resizes++)
    carousel.on('slides:change', change => changes.push({ updated: change.updated, fields: change.fields }))
    try {
      const strip = host.querySelector('.carousel__thumbnails')
      const buttons = [...strip.children]
      const images = buttons.map(button => button.firstElementChild)
      buttons[1].focus()
      carousel.next()
      const phaseBefore = carousel.getRenderState().phase
      const position = carousel.getRenderState().position
      const observer = new MutationObserver(() => {})
      observer.observe(strip, { childList: true, subtree: true, attributes: true })
      carousel.updateSlide(1, { meta: { title: 'Updated title' } })
      const metadataMutations = observer.takeRecords().length
      carousel.updateSlide(1, { thumb: `${image}#new` })
      const thumbnailMutations = observer.takeRecords().map(record => ({ type: record.type, attribute: record.attributeName }))
      const retained = buttons.every((button, index) => strip.children[index] === button && button.firstElementChild === images[index])
      const focused = document.activeElement === buttons[1]
      const sourceChanged = images[1].getAttribute('src') === `${image}#new`
      carousel.updateSlide(1, { thumb: undefined })
      const removedOnlyTarget = !buttons[1].firstElementChild && buttons[0].firstElementChild === images[0]
        && buttons[2].firstElementChild === images[2] && buttons.every((button, index) => strip.children[index] === button)
      observer.disconnect()
      return { phaseBefore, phaseAfter: carousel.getRenderState().phase, positionRetained: position === carousel.getRenderState().position,
        metadataMutations, thumbnailMutations, retained, focused, sourceChanged, removedOnlyTarget, resizes, changes }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result).toEqual({
    phaseBefore: 'animation', phaseAfter: 'animation', positionRetained: true,
    metadataMutations: 0, thumbnailMutations: [{ type: 'attributes', attribute: 'src' }],
    retained: true, focused: true, sourceChanged: true, removedOnlyTarget: true, resizes: 0,
    changes: [{ updated: [1], fields: ['meta'] }, { updated: [1], fields: ['thumb'] }, { updated: [1], fields: ['thumb'] }],
  })
})

test('dots and thumbnail buttons preserve keyboard destination through layout changes', async ({ page }) => {
  await page.evaluate(() => {
    const { Carousel, createDots, createThumbnails } = window.carouselApi
    const host = window.makeHost(400)
    window.focusCarousel = new Carousel(host, window.slidesFor([200, 200, 200, 200]), {
      loop: false, transitionDuration: 0, plugins: [createDots(), createThumbnails()],
    })
  })
  let gap = 12
  for (const label of ['Go to page 2', 'Go to slide 2']) {
    const control = page.getByRole('button', { name: label })
    await control.focus()
    await page.evaluate(gap => window.focusCarousel.update({ gap }), gap++)
    await expect(control).toBeFocused()
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => window.focusCarousel.getIndex())).toBe(1)
  }
  await page.evaluate(() => window.focusCarousel.destroy())
})

test('regenerated navigation controls do not steal explicitly redirected shadow focus', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { Carousel, createDots, createThumbnails } = window.carouselApi
    const css = await (await fetch('/styles/carousel.css')).text()
    const results = []
    for (const type of ['dots', 'thumbs']) for (const outerMode of ['open', 'closed'])
      for (const innerMode of ['open', 'closed']) for (const destination of ['none', 'inner', 'outer', 'sibling', 'document', 'host']) {
        const wrapper = document.createElement('div')
        document.body.append(wrapper)
        const outer = wrapper.attachShadow({ mode: outerMode })
        const innerHost = document.createElement('div')
        outer.append(innerHost)
        const inner = innerHost.attachShadow({ mode: innerMode })
        const style = document.createElement('style')
        style.textContent = css
        const host = document.createElement('div')
        host.style.width = '400px'
        inner.append(style, host)
        const carousel = new Carousel(host, window.slidesFor([200, 200, 200, 200]), {
          transitionDuration: 0, plugins: [type === 'dots' ? createDots() : createThumbnails()],
        })
        const button = document.createElement('button')
        button.textContent = 'Other control'
        let target = button
        if (destination === 'inner') inner.append(button)
        else if (destination === 'outer') outer.append(button)
        else if (destination === 'sibling') {
          const sibling = document.createElement('div')
          outer.append(sibling)
          sibling.attachShadow({ mode: innerMode }).append(button)
        } else if (destination === 'document') document.body.append(button)
        else if (destination === 'host') { innerHost.tabIndex = 0; target = innerHost }
        const selector = type === 'dots' ? '.carousel__dot' : '.carousel__thumb'
        const original = host.querySelectorAll(selector)[1]
        original.focus()
        if (inner.activeElement !== original) throw new Error('fixture failed to focus original navigation control')
        const active = () => destination === 'host'
          ? inner.activeElement === null && outer.activeElement === innerHost : target.matches(':focus')
        let blur = 0, redirected = false
        if (destination !== 'none') original.addEventListener('blur', () => {
          blur++
          target.focus()
          redirected = active()
        }, { once: true })
        carousel.update({ gap: 13 })
        const replacement = host.querySelectorAll(selector)[1]
        results.push({ type, outerMode, innerMode, destination, blur, redirected,
          targetFocused: active(), replacementFocused: inner.activeElement === replacement,
          retired: !original.isConnected })
        original.click()
        if (carousel.getIndex() !== 0) throw new Error('retired button still navigates')
        carousel.destroy()
        wrapper.remove()
        button.remove()
      }
    return results
  })
  expect(results).toHaveLength(48)
  for (const result of results) {
    expect(result.retired, JSON.stringify(result)).toBe(true)
    if (result.destination === 'none') expect(result.replacementFocused, JSON.stringify(result)).toBe(true)
    else {
      expect(result.blur, JSON.stringify(result)).toBe(1)
      expect(result.redirected, JSON.stringify(result)).toBe(true)
      expect(result.targetFocused, JSON.stringify(result)).toBe(true)
      expect(result.replacementFocused, JSON.stringify(result)).toBe(false)
    }
  }
})

test('embedded navigation rebuilds retain focus only while their document owns it', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { Carousel, createDots, createThumbnails } = window.carouselApi
    const results = []
    for (const type of ['dots', 'thumbs']) for (const destination of ['none', 'owner', 'parent', 'sibling', 'already-outside']) {
      const frame = document.createElement('iframe'), sibling = document.createElement('iframe')
      document.body.append(frame, sibling)
      const doc = frame.contentDocument
      const host = doc.createElement('div'), ownerControl = doc.createElement('button')
      const siblingControl = sibling.contentDocument.createElement('button'), parentControl = document.createElement('button')
      doc.body.append(host, ownerControl)
      sibling.contentDocument.body.append(siblingControl)
      document.body.append(parentControl)
      const carousel = new Carousel(host, window.slidesFor([100, 100, 100]), {
        transitionDuration: 0, plugins: [type === 'dots' ? createDots() : createThumbnails()],
      })
      const selector = type === 'dots' ? '.carousel__dot' : '.carousel__thumb'
      const original = host.querySelectorAll(selector)[1]
      original.focus()
      if (!doc.hasFocus() || doc.activeElement !== original) throw new Error('fixture failed to focus embedded control')
      const target = destination === 'owner' ? ownerControl : destination === 'sibling' ? siblingControl : parentControl
      const active = () => target.matches(':focus') && target.ownerDocument.hasFocus()
      let blur = 0, redirected = false
      if (destination === 'already-outside') target.focus()
      else if (destination !== 'none') original.addEventListener('blur', () => {
        blur++
        target.focus()
        redirected = active()
      }, { once: true })
      const before = doc.hasFocus()
      carousel.update({ gap: 25 })
      const replacement = host.querySelectorAll(selector)[1]
      results.push({ type, destination, before, blur, redirected, targetFocused: active(),
        replacementFocused: doc.hasFocus() && doc.activeElement === replacement, ownerFocus: doc.hasFocus() })
      carousel.destroy()
      frame.remove()
      sibling.remove()
      parentControl.remove()
    }
    return results
  })
  expect(results).toHaveLength(10)
  for (const result of results) {
    if (result.destination === 'none') expect(result.replacementFocused, JSON.stringify(result)).toBe(true)
    else {
      if (result.destination === 'already-outside') expect(result.before, JSON.stringify(result)).toBe(false)
      else {
        expect(result.blur, JSON.stringify(result)).toBe(1)
        expect(result.redirected, JSON.stringify(result)).toBe(true)
      }
      expect(result.targetFocused, JSON.stringify(result)).toBe(true)
      expect(result.replacementFocused, JSON.stringify(result)).toBe(false)
      expect(result.ownerFocus, JSON.stringify(result)).toBe(result.destination === 'owner')
    }
  }
})

test('navigation focus capture is scoped to the focused rebuild and always released', async ({ page }) => {
  const results = await page.evaluate(() => {
    const { Carousel, createDots, createThumbnails } = window.carouselApi
    const results = []
    const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener
    for (const type of ['dots', 'thumbs']) for (const mode of ['unfocused', 'normal', 'throw', 'remove', 'replace']) {
      const wrapper = document.createElement('div')
      document.body.append(wrapper)
      const outer = wrapper.attachShadow({ mode: 'closed' }), innerHost = document.createElement('div')
      outer.append(innerHost)
      const inner = innerHost.attachShadow({ mode: 'closed' }), host = document.createElement('div')
      host.style.width = '400px'
      inner.append(host)
      const factory = type === 'dots' ? createDots : createThumbnails
      const plugin = factory()
      const carousel = new Carousel(host, window.slidesFor([200, 200, 200]), {
        transitionDuration: 0, plugins: [plugin],
      })
      const selector = type === 'dots' ? '.carousel__dot' : '.carousel__thumb'
      const original = host.querySelectorAll(selector)[1]
      if (mode !== 'unfocused') original.focus()
      const tracked = new Map(), roots = new Set([document, outer, inner])
      let added = 0, removed = 0, retired = false
      EventTarget.prototype.addEventListener = function (name, handler, options) {
        if (name === 'focusin' && options === true && roots.has(this)) {
          if (!tracked.has(this)) tracked.set(this, new Set())
          tracked.get(this).add(handler)
          added++
        }
        return add.call(this, name, handler, options)
      }
      EventTarget.prototype.removeEventListener = function (name, handler, options) {
        if (name === 'focusin' && options === true && tracked.get(this)?.delete(handler)) removed++
        return remove.call(this, name, handler, options)
      }
      try {
        const parent = original.parentElement
        // Controlled removal failure exercises finally without changing the
        // browser's real focus behavior in the remaining cases.
        if (mode === 'throw') parent.replaceChildren = () => { throw new Error('test removal failure') }
        if (mode === 'remove' || mode === 'replace') original.addEventListener('blur', () => {
          retired = carousel.unuse(plugin.name)
          if (mode === 'replace') carousel.use(factory())
        }, { once: true })
        try { carousel.update({ gap: 13 }) } catch (error) {
          if (mode !== 'throw') throw error
        }
        const replacement = host.querySelectorAll(selector)[1]
        results.push({ type, mode, added, removed, remaining: [...tracked.values()].reduce((n, set) => n + set.size, 0),
          retired, count: host.querySelectorAll(selector).length, focused: inner.activeElement === replacement,
          originalRetained: original.isConnected })
      } finally {
        EventTarget.prototype.addEventListener = add
        EventTarget.prototype.removeEventListener = remove
        carousel.destroy()
        wrapper.remove()
      }
    }
    return results
  })
  expect(results).toHaveLength(10)
  for (const result of results) {
    expect(result.remaining, JSON.stringify(result)).toBe(0)
    expect(result.removed, JSON.stringify(result)).toBe(result.added)
    if (result.mode === 'unfocused') expect(result.added, JSON.stringify(result)).toBe(0)
    else expect(result.added, JSON.stringify(result)).toBe(3)
    if (result.mode === 'normal') expect(result.focused, JSON.stringify(result)).toBe(true)
    if (result.mode === 'throw') expect(result.originalRetained, JSON.stringify(result)).toBe(true)
    if (result.mode === 'remove' || result.mode === 'replace') {
      expect(result.retired, JSON.stringify(result)).toBe(true)
      expect(result.count, JSON.stringify(result)).toBe(result.mode === 'remove' ? 0 : 3)
      expect(result.focused, JSON.stringify(result)).toBe(false)
    }
  }
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const kind of ['dots', 'thumbs']) {
    for (const scope of ['light', 'open', 'closed', 'iframe']) {
      test(`navigation rebuild retains the host redirected destination: ${entry} ${kind} ${scope}`, async ({ page }) => {
        for (const action of ['none', 'sibling', 'set', 'move', 'outside']) {
          await page.evaluate(async ({ entry, kind, scope, action }) => {
            const { Carousel, createDots, createThumbnails } = await import(entry)
            const wrapper = document.createElement(scope === 'iframe' ? 'iframe' : 'div')
            document.body.append(wrapper)
            const tree = scope === 'iframe' ? wrapper.contentDocument.body
              : scope === 'light' ? wrapper : wrapper.attachShadow({ mode: scope })
            const doc = tree.ownerDocument
            const host = doc.createElement('div')
            host.style.width = '400px'
            const outside = doc.createElement('button')
            outside.textContent = 'Other control'
            tree.append(host, outside)
            const slides = window.slidesFor([200, 200, 200])
            const carousel = new Carousel(host, slides, {
              transitionDuration: 0, plugins: [kind === 'dots' ? createDots() : createThumbnails()],
            })
            const selector = kind === 'dots' ? '.carousel__dot' : '.carousel__thumb'
            const buttons = () => [...host.querySelectorAll(selector)]
            const original = buttons()[1]
            let blur = 0, trustedTab = false, trustedClick = false, redirected = false
            let destination, destinationLabel
            original.addEventListener('focus', event => { trustedTab = event.isTrusted }, { once: true })
            original.addEventListener('blur', () => {
              blur++
              if (action === 'none') return
              if (action === 'set') carousel.setSlides([...slides, ...window.slidesFor([200, 200]).map((slide, i) => ({ ...slide, id: 'new-' + i }))])
              else if (action === 'move') carousel.moveSlide(2, 0)
              destination = action === 'outside' ? outside : buttons().at(-1)
              destinationLabel = destination.getAttribute('aria-label')
              destination.focus()
              redirected = destination.matches(':focus')
            }, { once: true })
            buttons()[0].focus()
            window.navigationRedirectFixture = {
              update() {
                if (!original.matches(':focus')) throw new Error('fixture did not Tab to the original button')
                carousel.update({ gap: 13 })
                const active = buttons().find(button => button.matches(':focus'))
                const targetIndex = action === 'none' ? 1 : action === 'outside' ? -1 : buttons().length - 1
                const target = targetIndex < 0 ? outside : buttons()[targetIndex]
                target.addEventListener('click', event => { trustedClick = event.isTrusted }, { once: true })
                return { blur, trustedTab, redirected, destinationLabel,
                  activeLabel: active?.getAttribute('aria-label') ?? null,
                  expectedLabel: target.getAttribute('aria-label'),
                  targetFocused: target.matches(':focus'), originalRetired: !original.isConnected,
                  destinationRetired: destination ? !destination.isConnected : null,
                  count: buttons().length, slideCount: carousel.getSlideCount(), index: carousel.getIndex() }
              },
              afterClick() { return { trustedClick, index: carousel.getIndex() } },
              destroy() { carousel.destroy(); wrapper.remove() },
            }
          }, { entry, kind, scope, action })
          try {
            await page.keyboard.press('Tab')
            const result = await page.evaluate(() => window.navigationRedirectFixture.update())
            const expectedIndex = action === 'move' ? 1 : 0
            expect(result, action).toMatchObject({
              blur: 1, trustedTab: true, redirected: action !== 'none',
              originalRetired: true, targetFocused: true,
              count: action === 'set' ? 5 : 3, slideCount: action === 'set' ? 5 : 3,
              index: expectedIndex,
            })
            expect(result.activeLabel, action).toBe(result.expectedLabel)
            if (action !== 'none' && action !== 'outside') {
              expect(result.destinationRetired, action).toBe(true)
              expect(result.destinationLabel, action).toBe(result.expectedLabel)
            }
            if (action === 'outside') expect(result.destinationRetired, action).toBe(false)
            await page.keyboard.press('Enter')
            expect(await page.evaluate(() => window.navigationRedirectFixture.afterClick()), action).toEqual({
              trustedClick: true, index: action === 'none' ? 1 : action === 'outside' ? expectedIndex : result.slideCount - 1,
            })
          } finally {
            await page.evaluate(() => window.navigationRedirectFixture.destroy())
          }
        }
      })
    }
  }
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test('thumbnail focus follows retained slide identity through collection edits (' + entry + ')', async ({ page }) => {
    for (const action of ['move', 'set', 'insert', 'remove', 'resize', 'duplicate']) {
      const expected = await page.evaluate(async ({ entry, action }) => {
        const { Carousel, createThumbnails } = await import(entry)
        const host = document.createElement('div')
        host.style.width = '500px'
        document.body.append(host)
        const anonymous = { content: '<div>Repeated card</div>' }
        const data = action === 'duplicate'
          ? [{ id: 'a', content: 'A' }, anonymous, anonymous, { id: 'd', content: 'D' }]
          : ['a','b','c','d'].map(id => ({ id, content: id.toUpperCase() }))
        const carousel = new Carousel(host, data, { transitionDuration: 0, plugins: [createThumbnails()] })
        const buttons = () => [...host.querySelectorAll('.carousel__thumb')]
        const focusedIndex = action === 'duplicate' ? 2 : 1
        const destination = carousel.getSlideElement(focusedIndex)
        const originalButton = buttons()[focusedIndex]
        const selected = carousel.getSlideElement(0)
        buttons()[focusedIndex - 1].focus()
        window.thumbIdentityFixture = {
          mutate() {
            if (!originalButton.matches(':focus')) throw new Error('native Tab did not focus the intended thumbnail')
            if (action === 'move') carousel.moveSlide(1, 3)
            else if (action === 'set') carousel.setSlides(['a','d','c','b'].map(id =>
              ({ id, content: 'Updated ' + id })))
            else if (action === 'insert') carousel.addSlide({ id: 'new', content: 'New' }, 0)
            else if (action === 'remove') carousel.removeSlide(1)
            else if (action === 'resize') carousel.update({ gap: 12 })
            else carousel.moveSlide(2, 0)
            const index = carousel.getSlideElements().indexOf(destination)
            const wanted = index >= 0 ? index : carousel.getIndex()
            const active = buttons().indexOf(document.activeElement)
            return { wanted, active, originalRetired: !originalButton.isConnected,
              selectedRetained: carousel.getSlideElement(carousel.getIndex()) === selected }
          },
          afterClick(wanted) { return carousel.getIndex() === wanted },
          destroy() { carousel.destroy(); host.remove() },
        }
        return action
      }, { entry, action })
      try {
        await page.keyboard.press('Tab')
        const result = await page.evaluate(() => window.thumbIdentityFixture.mutate())
        expect(result.originalRetired, expected).toBe(true)
        expect(result.selectedRetained, expected).toBe(true)
        expect(result.active, expected).toBe(result.wanted)
        await page.keyboard.press('Enter')
        expect(await page.evaluate(wanted => window.thumbIdentityFixture.afterClick(wanted), result.wanted), expected).toBe(true)
      } finally { await page.evaluate(() => window.thumbIdentityFixture.destroy()) }
    }
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`replacing focused thumbnails from their blur callback preserves the new side layout (${entry})`, async ({ page }) => {
    await page.route('**/__thumbnail_marker_owner__', route => route.fulfill({
      contentType: 'text/html',
      body: '<link rel="stylesheet" href="/styles/carousel.css"><div id="gallery" style="width:480px"></div><script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>',
    }))
    await page.goto('/__thumbnail_marker_owner__')
    await page.evaluate(async entry => {
      const { Carousel, createThumbnails } = await import(entry)
      const host = document.getElementById('gallery')
      const carousel = new Carousel(host, ['A','B','C'].map(content => ({ content })), {
        transitionDuration: 0, plugins: [createThumbnails({ position: 'left' })],
      })
      const root = host.querySelector('.carousel')
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      window.thumbnailOwnerFixture = { carousel, root, createThumbnails }
    }, entry)
    const result = await page.evaluate(() => {
      const { carousel, root, createThumbnails } = window.thumbnailOwnerFixture
      const old = root.querySelector('.carousel__thumbnails')
      const oldThumb = old.querySelector('button:nth-child(2)')
      oldThumb.focus()
      const focused = oldThumb === document.activeElement
      let blurred = false
      oldThumb.addEventListener('blur', () => {
        blurred = true
        carousel.use(createThumbnails({ position: 'right' }))
      }, { once: true })
      const removed = carousel.unuse('thumbnails')
      const container = root.querySelector('.carousel__thumbnails')
      const viewport = root.querySelector('.carousel__viewport')
      const a = container?.getBoundingClientRect(), b = viewport.getBoundingClientRect()
      return {
        focused, blurred, removed, oldGone: !old.isConnected, replacement: !!carousel.getPlugin('thumbnails'),
        count: root.querySelectorAll('.carousel__thumbnails').length,
        markers: [root.classList.contains('carousel--thumbs-left'), root.classList.contains('carousel--thumbs-right')],
        flex: getComputedStyle(root).display, beside: !!a && a.left >= b.right - 1,
      }
    })
    expect(result).toEqual({ focused: true, blurred: true, removed: true, oldGone: true, replacement: true, count: 1,
      markers: [false, true], flex: 'flex', beside: true })
    await page.getByRole('button', { name: 'Go to slide 3' }).click()
    expect(await page.evaluate(() => window.thumbnailOwnerFixture.carousel.getIndex())).toBe(2)
    const retired = await page.evaluate(() => {
      const { carousel, root } = window.thumbnailOwnerFixture
      carousel.unuse('thumbnails')
      const status = {
        markers: [root.classList.contains('carousel--thumbs-left'), root.classList.contains('carousel--thumbs-right')],
        count: root.querySelectorAll('.carousel__thumbnails').length,
      }
      carousel.destroy()
      return status
    })
    expect(retired).toEqual({ markers: [false, false], count: 0 })
  })
}
