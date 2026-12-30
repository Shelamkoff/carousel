import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/__effects_contract__', route => route.fulfill({
    contentType: 'text/html', body: `<!doctype html>
      <link rel="stylesheet" href="/styles/carousel.css">
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
  }))
  await page.goto('/__effects_contract__')
})

test('fade restores inline style priority after completion and cancellation', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '500px'
    document.body.append(host)
    const carousel = new Carousel(host, [0, 1, 2].map(index => ({
      content: `<article style="height:160px">Slide ${index}</article>`,
    })), { transition: 'fade', transitionDuration: 50 })
    const first = carousel.getSlideElement(0)
    first.style.setProperty('opacity', '.7', 'important')
    first.style.setProperty('visibility', 'visible', 'important')
    const read = () => ['opacity', 'visibility'].map(property => ({
      property, value: first.style.getPropertyValue(property),
      priority: first.style.getPropertyPriority(property),
    }))
    const expected = read()
    try {
      const end = new Promise(resolve => carousel.once('transition:end', resolve))
      carousel.next()
      await end
      const completed = read()
      carousel.prev()
      carousel.update({ gap: 10 })
      return { expected, completed, cancelled: read() }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result.completed).toEqual(result.expected)
  expect(result.cancelled).toEqual(result.expected)
})

test('an error from a retired effect render cannot dispose its replacement instance', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createSlideEffect } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '500px'
    document.body.append(host)
    const carousel = new Carousel(host, [{ content: 'A' }, { content: 'B' }], { transitionDuration: 0 })
    let instances = 0
    let replace = false
    const destroyed = []
    const rendered = []
    const errors = []
    carousel.on('effect:error', value => errors.push(value.error.message))
    const effect = createSlideEffect({ name: 'replaceable', create({ setStyle }) {
      const instance = ++instances
      return {
        render(state) {
          rendered.push(instance)
          if (instance === 1 && replace) {
            replace = false
            carousel.unuse(effect.name)
            carousel.use(effect)
            throw new Error('retired render failed')
          }
          for (const slide of state.slides) setStyle(slide.element, '--effect-instance', String(instance))
        },
        destroy() { destroyed.push(instance) },
      }
    } })
    try {
      carousel.use(effect)
      replace = true
      carousel.next()
      await Promise.resolve()
      carousel.prev()
      return { instances, destroyed: [...destroyed], rendered, errors,
        value: carousel.getSlideElement(0).style.getPropertyValue('--effect-instance') }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result.instances).toBe(2)
  expect(result.destroyed).toEqual([1])
  expect(result.rendered).toContain(2)
  expect(result.value).toBe('2')
  expect(result.errors).toEqual([])
})

test('a prior render listener can replace slides without disabling later effects', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createSlideEffect } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '500px'
    document.body.append(host)
    const carousel = new Carousel(host, [{ id: 'a', content: 'A' }, { id: 'b', content: 'B' }],
      { transitionDuration: 0 })
    let replace = false
    let destroyed = 0
    const errors = []
    carousel.on('effect:error', value => errors.push(value.error.message))
    carousel.on('render', () => {
      if (!replace) return
      replace = false
      carousel.setSlides([{ id: 'new-a', content: 'New A' }, { id: 'new-b', content: 'New B' }])
    })
    const effect = createSlideEffect({ name: 'after-rebuild', create({ setStyle }) {
      return {
        render(state) {
          for (const slide of state.slides) setStyle(slide.element, '--frame-focus', String(slide.focus))
        },
        destroy() { destroyed++ },
      }
    } })
    try {
      carousel.use(effect)
      replace = true
      carousel.next()
      carousel.goTo(0)
      return { errors, destroyed, ids: carousel.getSlides().map(slide => slide.id),
        values: carousel.getSlideElements().map(slide => slide.style.getPropertyValue('--frame-focus')) }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result.errors).toEqual([])
  expect(result.destroyed).toBe(0)
  expect(result.ids).toEqual(['new-a', 'new-b'])
  expect(result.values).toEqual(['1', '0'])
})

test('a superseded reset cannot clear styles and wrappers from a nested rebuild', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel, createSlideEffect, createParallax } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '500px'
    document.body.append(host)
    const carousel = new Carousel(host, [{ id: 'a', content: 'A' }, { id: 'b', content: 'B' }],
      { transitionDuration: 0 })
    let replace = false
    const errors = []
    carousel.on('effect:error', value => errors.push(value.error.message))
    carousel.on('render:reset', () => {
      if (!replace) return
      replace = false
      carousel.setSlides([{ id: 'new-a', content: 'New A' }, { id: 'new-b', content: 'New B' }])
    })
    carousel.use(createSlideEffect({ name: 'nested-reset', create({ setStyle }) {
      return { render(state) {
        for (const slide of state.slides) setStyle(slide.element, '--frame-focus', String(slide.focus))
      } }
    } })).use(createParallax())
    try {
      replace = true
      carousel.update({ gap: 10 })
      return { errors, ids: carousel.getSlides().map(slide => slide.id),
        values: carousel.getSlideElements().map(slide => slide.style.getPropertyValue('--frame-focus')),
        wrappers: host.querySelectorAll('.carousel__parallax').length }
    } finally { carousel.destroy(); host.remove() }
  })
  expect(result.errors).toEqual([])
  expect(result.ids).toEqual(['new-a', 'new-b'])
  expect(result.values).toEqual(['1', '0'])
  expect(result.wrappers).toBe(2)
})

for (const loop of [false, true]) {
  test(`targeted parallax resets preserve other native layers${loop ? ' and loop copies' : ''}`, async ({ page }) => {
    const result = await page.evaluate(async loop => {
      const { Carousel, createParallax } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '500px'
      document.body.append(host)
      const carousel = new Carousel(host, [0, 1].map(index => ({
        content: () => {
          const card = document.createElement('article')
          card.style.height = '160px'
          card.innerHTML = `<input value="Card ${index}">`
          return card
        },
      })), { transitionDuration: 0, loop, slidesPerView: loop ? 2.5 : 1, plugins: [createParallax()] })
      try {
        const untouched = [...host.querySelectorAll('.carousel__slide[data-index="0"]')]
          .map(slide => ({ slide, wrapper: slide.firstElementChild, layer: slide.firstElementChild.firstElementChild,
            transform: slide.firstElementChild.firstElementChild.style.transform }))
        const changed = carousel.getSlideElement(1).firstElementChild
        const input = carousel.getSlideElement(0).querySelector('input')
        let inputs = 0
        input.addEventListener('input', () => inputs++)
        input.value = 'User editing'; input.focus(); input.setSelectionRange(2, 6)
        const inspect = () => ({
          preserved: untouched.every(({ slide, wrapper, layer, transform }) => slide.firstElementChild === wrapper
            && wrapper.firstElementChild === layer && layer.style.transform === transform),
          native: carousel.getSlideElement(0).querySelector('input') === input && document.activeElement === input
            && input.value === 'User editing' && input.selectionStart === 2 && input.selectionEnd === 6,
        })
        carousel.updateSlide(1, { content: '<article style="height:160px">Replacement</article>' })
        const updated = inspect()
        const targetReplaced = carousel.getSlideElement(1).firstElementChild !== changed
        carousel.refresh(1)
        const refreshed = inspect()
        input.dispatchEvent(new Event('input'))
        carousel.refresh()
        return { updated, refreshed, targetReplaced, inputs, visualCount: untouched.length,
          fullReset: untouched.every(({ slide, wrapper }) => slide.firstElementChild !== wrapper),
          nested: host.querySelectorAll('.carousel__parallax .carousel__parallax').length }
      } finally { carousel.destroy(); host.remove() }
    }, loop)
    expect(result.updated).toEqual({ preserved: true, native: true })
    expect(result.refreshed).toEqual({ preserved: true, native: true })
    expect(result.targetReplaced).toBe(true)
    expect(result.inputs).toBe(1)
    expect(result.visualCount).toBeGreaterThanOrEqual(loop ? 2 : 1)
    expect(result.fullReset).toBe(true)
    expect(result.nested).toBe(0)
  })
}

test('parallax unwrap cannot continue stale DOM moves after a custom element replaces content', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const result = await page.evaluate(async () => {
    const { Carousel, createParallax } = await import('/src/index.js')
    let replace = null
    customElements.define('parallax-reset-probe', class extends HTMLElement {
      connectedCallback() { replace?.() }
      connectedMoveCallback() { replace?.() }
    })
    const host = document.createElement('div')
    host.style.width = '500px'
    document.body.append(host)
    const carousel = new Carousel(host, [
      { content: '<parallax-reset-probe></parallax-reset-probe><input value="retired">' },
      { content: '<article>Second</article>' },
    ], { transitionDuration: 0, plugins: [createParallax()] })
    try {
      replace = () => {
        replace = null
        carousel.updateSlide(0, { content: '<article>New owner</article>' })
      }
      carousel.update({ gap: 12 })
      return { text: carousel.getSlideElement(0).textContent,
        staleInputs: host.querySelectorAll('input').length,
        layers: host.querySelectorAll('.carousel__parallax__layer').length }
    } finally { replace = null; carousel.destroy(); host.remove() }
  })
  expect(errors).toEqual([])
  expect(result).toEqual({ text: 'New owner', staleInputs: 0, layers: 2 })
})

test('parallax child moves cannot restore superseded numeric frame transforms', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const results = await page.evaluate(async () => {
    const { Carousel, createParallax } = await import('/src/index.js')
    let hook = null
    customElements.define('parallax-frame-probe', class extends HTMLElement {
      connectedCallback() { hook?.(this) }
      connectedMoveCallback() { hook?.(this) }
    })
    const results = []
    for (const loop of [false, true]) {
      for (const orientation of ['horizontal', 'vertical']) {
        for (const nested of [false, true]) {
          const host = document.createElement('div')
          host.style.width = '500px'
          host.style.height = '300px'
          document.body.append(host)
          const carousel = new Carousel(host, [
            { content: '<parallax-frame-probe></parallax-frame-probe><input value="Original"><span>Sibling</span>' },
            { content: '<article style="height:180px">Second</article>' },
            { content: '<article style="height:180px">Third</article>' },
          ], { loop, orientation, viewportHeight: 300, transitionDuration: 0 })
          const slide = carousel.getSlideElement(0)
          const children = [...slide.childNodes]
          const probe = slide.querySelector('parallax-frame-probe')
          const input = slide.querySelector('input')
          input.value = 'Retained editor'
          if (!nested) {
            input.focus()
            input.setSelectionRange(2, 6)
          }
          let invoked = 0
          if (nested) hook = element => {
            if (element !== probe) return
            hook = null
            invoked++
            carousel.goTo(1)
          }
          try {
            carousel.use(createParallax({ factor: .2 }))
            const frame = carousel.getRenderState()
            const records = frame.slides.map(slot => {
              const layer = slot.element.querySelector(':scope > .carousel__parallax > .carousel__parallax__layer')
              const axis = frame.orientation === 'vertical' ? 'Y' : 'X'
              const transform = layer?.style.transform
              return { axis, transform, expected: frame.reducedMotion ? 0 : slot.progress * -.2 * 100 }
            })
            const currentFrame = records.every(({ axis, transform, expected }) => {
              if (!transform?.startsWith('translate' + axis + '(')) return false
              const actual = Number(transform.slice(('translate' + axis + '(').length, -2))
              return Math.abs(actual - expected) < 1e-6
            })
            const layer = slide.querySelector(':scope > .carousel__parallax > .carousel__parallax__layer')
            const retained = children.length === layer.childNodes.length &&
              children.every((node, i) => layer.childNodes[i] === node)
            const focus = nested || (document.activeElement === input && input.selectionStart === 2 && input.selectionEnd === 6)
            const index = carousel.getIndex()
            carousel.unuse('parallax')
            results.push({ loop, orientation, nested, invoked, index, currentFrame, retained, focus,
              editor: slide.querySelector('input') === input && input.value === 'Retained editor',
              restored: children.length === slide.childNodes.length &&
                children.every((node, i) => slide.childNodes[i] === node) &&
                !host.querySelector('.carousel__parallax'),
            })
          } finally {
            hook = null
            carousel.destroy()
            host.remove()
          }
        }
      }
    }
    return results
  })
  expect(errors).toEqual([])
  expect(results).toHaveLength(8)
  for (const result of results) {
    expect(result, JSON.stringify(result)).toMatchObject({
      invoked: result.nested ? 1 : 0, index: result.nested ? 1 : 0,
      currentFrame: true, retained: true, focus: true, editor: true, restored: true,
    })
  }
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test('effect shorthand removal restores partial host declarations (' + entry + ')', async ({ page }) => {
    const result = await page.evaluate(async entry => {
      const { Carousel, createSlideEffect } = await import(entry)
      const host = document.createElement('div')
      host.style.width = '500px'
      document.body.append(host)
      const carousel = new Carousel(host, [{ content: '<div class="card">A</div>' }, { content: 'B' }],
        { transitionDuration: 0 })
      const card = carousel.getSlideElement(0).querySelector('.card')
      const cases = [
        ['margin', '10px', [['margin-left', '7px', 'important']]],
        ['padding', '12px 14px', [['padding-top', '3px', ''], ['padding-right', '6px', 'important']]],
        ['border', '2px solid red', [['border-left-width', '4px', 'important'], ['border-top-style', 'dotted', '']]],
      ]
      const values = () => [...card.style].sort().map(name => [
        name, card.style.getPropertyValue(name), card.style.getPropertyPriority(name),
      ])
      const observations = []
      const effect = (name, property, value) => createSlideEffect({ name, create({ setStyle }) {
        return { render() { setStyle(card, property, value) } }
      } })
      try {
        for (const [property, applied, initial] of cases) {
          card.style.cssText = ''
          for (const args of initial) card.style.setProperty(...args)
          const expected = values()
          const first = effect('first', property, applied)
          const second = effect('second', property, applied)
          carousel.use(first)
          carousel.use(second)
          const during = card.style.getPropertyValue(property)
          carousel.unuse(first.name)
          const remaining = card.style.getPropertyValue(property)
          card.style.setProperty('color', 'green')
          carousel.unuse(second.name)
          observations.push({ during: Boolean(during), remaining: Boolean(remaining), actual: values(),
            expected: [...expected, ['color', 'green', '']].sort((a, b) => a[0].localeCompare(b[0])) })
        }
        // A complete, variable-backed host shorthand is serialized as one value;
        // it must remain intact when restored as a whole.
        card.style.cssText = 'margin: var(--host-margin) !important'
        const whole = card.style.cssText
        const complete = effect('complete', 'margin', '10px')
        carousel.use(complete)
        carousel.unuse(complete.name)
        const restoredWhole = card.style.cssText
        card.style.cssText = 'margin-left:7px !important'
        const empty = effect('empty', 'margin', '')
        carousel.use(empty)
        const cleared = card.style.cssText
        carousel.unuse(empty.name)
        const restoredEmpty = card.style.cssText
        carousel.use(empty)
        card.style.setProperty('margin-top', '9px', 'important')
        carousel.unuse(empty.name)
        return { observations, whole, restoredWhole, cleared, restoredEmpty, newer: card.style.cssText }
      } finally { carousel.destroy(); host.remove() }
    }, entry)
    for (const { during, remaining, actual, expected } of result.observations) {
      expect(during).toBe(true)
      expect(remaining).toBe(true)
      expect(actual).toEqual(expected)
    }
    expect(result.restoredWhole).toBe(result.whole)
    expect(result.cleared).toBe('')
    expect(result.restoredEmpty).toBe('margin-left: 7px !important;')
    expect(result.newer).toBe('margin-top: 9px !important;')
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test('overlapping shorthand and longhand effect owners release independently (' + entry + ')', async ({ page }) => {
    const observations = await page.evaluate(async entry => {
      const { Carousel, createSlideEffect } = await import(entry)
      const host = document.createElement('div')
      host.style.width = '500px'
      document.body.append(host)
      const carousel = new Carousel(host, [{ content: '<div class="card">A</div>' }, { content: 'B' }],
        { transitionDuration: 0 })
      const card = carousel.getSlideElement(0).querySelector('.card')
      const values = () => ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'].map(name =>
        [card.style.getPropertyValue(name), card.style.getPropertyPriority(name)])
      let margin = '10px'
      const effect = (name, property, getValue) => createSlideEffect({ name, create({ setStyle }) {
        return { render() { setStyle(card, property, getValue()) } }
      } })
      const output = []
      const original = [['', ''], ['', ''], ['', ''], ['7px', 'important']]
      try {
        for (const reverse of [false, true]) {
          card.style.cssText = 'margin-left:7px !important'
          margin = '10px'
          const shorthand = effect('short', 'margin', () => margin)
          const longhand = effect('long', 'margin-left', () => '20px')
          carousel.use(shorthand)
          carousel.use(longhand)
          output.push([values(), [['10px', ''], ['10px', ''], ['10px', ''], ['20px', '']]])
          margin = '12px'
          carousel.next()
          output.push([values(), [['12px', ''], ['12px', ''], ['12px', ''], ['20px', '']]])
          if (reverse) {
            carousel.unuse(longhand.name)
            output.push([values(), Array.from({ length: 4 }, () => ['12px', ''])])
            carousel.unuse(shorthand.name)
          } else {
            carousel.unuse(shorthand.name)
            output.push([values(), [['', ''], ['', ''], ['', ''], ['20px', '']]])
            carousel.unuse(longhand.name)
          }
          output.push([values(), original])
          carousel.prev()
        }

        // A later application write is not owned by either effect.
        margin = '10px'
        const shorthand = effect('short', 'margin', () => margin)
        const longhand = effect('long', 'margin-left', () => '20px')
        carousel.use(shorthand)
        carousel.use(longhand)
        card.style.setProperty('margin-top', '9px', 'important')
        carousel.unuse(shorthand.name)
        output.push([values(), [['9px', 'important'], ['', ''], ['', ''], ['20px', '']]])
        carousel.unuse(longhand.name)
        output.push([values(), [['9px', 'important'], ['', ''], ['', ''], ['7px', 'important']]])

        // Separately named claims from a single effect also release independently.
        card.style.cssText = 'margin-left:7px !important'
        let useMargin = true
        const both = createSlideEffect({ name: 'both', create({ setStyle }) {
          return { render() {
            setStyle(card, 'margin', useMargin ? '10px' : null)
            setStyle(card, 'margin-left', '20px')
          } }
        } })
        carousel.use(both)
        useMargin = false
        carousel.next()
        output.push([values(), [['', ''], ['', ''], ['', ''], ['20px', '']]])
        carousel.unuse(both.name)
        output.push([values(), original])

        // Later shorthand acquisition also takes precedence over an already
        // installed longhand, and releases only its own declarations.
        const firstLong = effect('first-long', 'margin-left', () => '20px')
        const secondShort = effect('second-short', 'margin', () => '10px')
        carousel.use(firstLong)
        carousel.use(secondShort)
        output.push([values(), Array.from({ length: 4 }, () => ['10px', ''])])
        carousel.unuse(secondShort.name)
        output.push([values(), [['', ''], ['', ''], ['', ''], ['20px', '']]])
        carousel.unuse(firstLong.name)
        output.push([values(), original])

        // A variable-backed host shorthand retains its native serialization
        // when an effect's value changes on subsequent frames.
        card.style.cssText = 'margin: var(--host-margin) !important'
        const originalVariable = card.style.cssText
        margin = '10px'
        const variable = effect('variable', 'margin', () => margin)
        carousel.use(variable)
        margin = '12px'
        carousel.prev()
        carousel.unuse(variable.name)
        output.push([card.style.cssText, originalVariable])

        // A custom element can synchronously uninstall an effect from its
        // style callback. It must not be written again by the retired claim.
        let retire = null
        customElements.define('ledger-style-probe', class extends HTMLElement {
          static observedAttributes = ['style']
          attributeChangedCallback() {
            const callback = retire
            retire = null
            callback?.()
          }
        })
        const target = document.createElement('ledger-style-probe')
        target.style.cssText = 'margin-left:7px !important'
        card.append(target)
        let enabled = false
        const reentrant = createSlideEffect({ name: 'reentrant', create({ setStyle }) {
          return { render() { if (enabled) setStyle(target, 'margin', '10px') } }
        } })
        carousel.use(reentrant)
        enabled = true
        retire = () => carousel.unuse(reentrant.name)
        carousel.next()
        output.push([target.style.cssText, 'margin-left: 7px !important;'])
        return output
      } finally { carousel.destroy(); host.remove() }
    }, entry)
    for (const [actual, expected] of observations) expect(actual).toEqual(expected)
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const selector of [undefined, '.card']) {
    test(`focus effect excludes nested carousel targets (${entry}, ${selector ?? 'direct children'})`, async ({ page }) => {
      const result = await page.evaluate(async ({ entry, selector }) => {
        const { Carousel, createFocusEffect, createSlideEffect } = await import(entry)
        const host = document.body.appendChild(document.createElement('main'))
        host.style.width = '500px'
        const outer = new Carousel(host, [0, 1, 2].map(i => ({
          content: `<article class="card outer-card" style="height:140px;opacity:.25">Outer ${i}</article>`,
        })), { transitionDuration: 0 })
        const nestedHost = selector
          ? outer.getSlideElement(0).appendChild(document.createElement('section'))
          : outer.getSlideElement(0)
        const inner = new Carousel(nestedHost, [0, 1].map(i => ({
          content: `<article class="card inner-card" style="height:50px;opacity:.33">Inner ${i}</article>`,
        })), { transitionDuration: 0, plugins: [createFocusEffect({ name: 'inner', selector: '.card', scale: .7, opacity: .3 })] })
        const errors = []
        outer.on('effect:error', value => errors.push(value.name))
        const cards = outer.getSlideElements().map(slide => slide.querySelector('.outer-card'))
        const innerCards = inner.getSlideElements().map(slide => slide.querySelector('.inner-card'))
        const innerRoot = nestedHost.querySelector('.carousel')
        const read = elements => elements.map(element => [
          element.style.scale, element.style.opacity,
          element.style.translate === '0px' ? '0px 0px' : element.style.translate,
        ])
        const effect = createFocusEffect({ selector, name: 'outer', scale: .8, opacity: .5, offset: 16 })
        try {
          const priorInner = read(innerCards)
          outer.use(effect)
          const initial = read(cards)
          outer.next()
          const after = read(cards)
          const stableInner = read(innerCards)
          outer.unuse(effect.name)
          const restored = read(cards)
          const invalid = createSlideEffect({ name: 'outside-owner', create({ setStyle }) {
            return { render() { setStyle(innerCards[0], 'opacity', '0.1') } }
          } })
          outer.use(invalid)
          const strictGuard = errors.slice()
          inner.next()
          return {
            initial, after, restored, priorInner, stableInner, strictGuard,
            innerRoot: read([innerRoot])[0], innerActive: read(innerCards),
            outerIndex: outer.getIndex(), innerIndex: inner.getIndex(),
          }
        } finally { inner.destroy(); outer.destroy(); host.remove() }
      }, { entry, selector })
      expect(result.initial).toEqual([['1', '1', '0px 0px'], ['0.8', '0.5', '0px 16px'], ['0.8', '0.5', '0px 16px']])
      expect(result.after).toEqual([['0.8', '0.5', '0px 16px'], ['1', '1', '0px 0px'], ['0.8', '0.5', '0px 16px']])
      expect(result.restored).toEqual(Array.from({ length: 3 }, () => ['', '0.25', '']))
      expect(result.priorInner).toEqual(result.stableInner)
      expect(result.innerRoot).toEqual(['', '', ''])
      expect(result.strictGuard).toEqual(['outside-owner'])
      expect(result.innerActive).toEqual([['0.7', '0.3', '0px 0px'], ['1', '1', '0px 0px']])
      expect([result.outerIndex, result.innerIndex]).toEqual([1, 1])
    })
  }
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  for (const scope of ['main', 'iframe']) {
    test(`an idle effect follows live reduced-motion preferences (${entry}, ${scope})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.evaluate(async ({ entry, scope }) => {
        const { Carousel, createFocusEffect } = await import(entry)
        const frame = scope === 'iframe' ? document.body.appendChild(document.createElement('iframe')) : null
        const doc = frame?.contentDocument ?? document
        const host = doc.body.appendChild(doc.createElement('main'))
        host.style.width = '200px'
        if (frame) {
          const style = doc.createElement('link')
          style.rel = 'stylesheet'; style.href = '/styles/carousel.css'
          const loaded = new Promise((resolve, reject) => {
            style.addEventListener('load', resolve, { once: true })
            style.addEventListener('error', reject, { once: true })
          })
          doc.head.append(style); await loaded
        }
        const carousel = new Carousel(host, [0, 1, 2].map(i => ({
          content: `<article style="height:80px">Card ${i}</article>`,
        })), { transitionDuration: 0, plugins: [createFocusEffect({ scale: .8, opacity: .5, offset: 16 })] })
        const previous = carousel.getRenderState(), card = carousel.getSlideElement(1).firstElementChild
        let renders = 0, navigation = 0
        carousel.on('render', () => renders++)
        carousel.on('slide:change', () => navigation++)
        window.preferenceFixture = {
          carousel, frame, host, read() {
            const state = carousel.getRenderState()
            return { media: doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches,
              reduced: state?.reducedMotion, prior: previous.reducedMotion, scale: card.style.scale,
              translate: card.style.translate === '0px' ? '0px 0px' : card.style.translate,
              opacity: card.style.opacity, index: carousel.getIndex(), phase: state?.phase,
              position: state?.position, renders, navigation }
          },
        }
      }, { entry, scope })
      try {
        expect(await page.evaluate(() => preferenceFixture.read())).toMatchObject({
          media: false, reduced: false, prior: false, scale: '0.8', translate: '0px 16px', opacity: '0.5',
          index: 0, phase: 'idle', position: 0, renders: 0, navigation: 0,
        })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect.poll(() => page.evaluate(() => preferenceFixture.read())).toMatchObject({
          media: true, reduced: true, prior: false, scale: '1', translate: '0px 0px', opacity: '0.5',
          index: 0, phase: 'idle', position: 0, renders: 1, navigation: 0,
        })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await expect.poll(() => page.evaluate(() => preferenceFixture.read())).toMatchObject({
          media: false, reduced: false, prior: false, scale: '0.8', translate: '0px 16px', opacity: '0.5',
          index: 0, phase: 'idle', position: 0, renders: 2, navigation: 0,
        })
      } finally { await page.evaluate(() => {
        preferenceFixture.carousel.destroy(); preferenceFixture.host.remove(); preferenceFixture.frame?.remove()
      }) }
    })
  }
}


for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`fade preserves authored transition declarations and newer writes (${entry})`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
    for (const orientation of ['horizontal', 'vertical']) {
      for (const completion of ['normal', 'cancel', 'destroy']) {
        for (const profile of ['partial', 'mixed', 'full', 'variable', 'updated', 'empty']) {
          const start = await page.evaluate(async ({ entry, orientation, profile }) => {
            const { Carousel } = await import(entry)
            const host = document.createElement('div')
            host.style.width = '360px'
            document.body.append(host)
            const carousel = new Carousel(host, [{ content: 'a' }, { content: 'b' }],
              { orientation, viewportHeight: 140, transition: 'fade', transitionDuration: 1000 })
            const slide = carousel.getSlideElement(0)
            const control = document.createElement('div')
            const names = ['transition', 'transition-property', 'transition-duration', 'transition-delay',
              'transition-timing-function', 'transition-behavior', 'background-color']
            const read = style => names.map(name => [style.getPropertyValue(name), style.getPropertyPriority(name)])
            const declarations = profile === 'full' ? 'transition: color 200ms linear 70ms !important'
              : profile === 'variable' ? '--host-transition: color 250ms; transition: var(--host-transition) !important'
                : profile === 'empty' ? '' : profile === 'mixed'
                  ? 'transition-property: color; transition-duration: 200ms !important; transition-delay: 80ms; transition-timing-function: linear'
                  : 'transition-duration: 200ms !important; transition-delay: 70ms'
            slide.style.cssText += ';' + declarations + '; background-color: red'
            control.style.cssText = declarations + '; background-color: red'
            window.fadeTransitionStyle = { carousel, host, slide, control, read }
            carousel.next()
            return slide.style.getPropertyValue('transition')
          }, { entry, orientation, profile })
          try {
            expect(start, orientation + ' ' + profile).toBe('none')
            await page.clock.runFor(64)
            if (profile === 'updated') await page.evaluate(() => {
              const { slide, control } = window.fadeTransitionStyle
              for (const element of [slide, control]) {
                element.style.setProperty('transition-delay', '90ms', 'important')
                element.style.setProperty('background-color', 'blue')
              }
            })
            if (completion === 'normal') await page.clock.runFor(1200)
            else if (completion === 'cancel') await page.evaluate(() => fadeTransitionStyle.carousel.update({ gap: 8 }))
            else await page.evaluate(() => fadeTransitionStyle.carousel.destroy())
            const result = await page.evaluate(() => {
              const { slide, control, read } = fadeTransitionStyle
              return { actual: read(slide.style), expected: read(control.style) }
            })
            expect(result.actual, [orientation, completion, profile].join(' ')).toEqual(result.expected)
          } finally {
            await page.evaluate(() => {
              fadeTransitionStyle.carousel.destroy()
              fadeTransitionStyle.host.remove()
            })
          }
        }
      }
    }
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`focus effect owns its captured selector independently of other effects (${entry})`, async ({ page }) => {
    const results = await page.evaluate(async entry => {
      const { Carousel, createFocusEffect } = await import(entry)
      const results = []
      for (const mode of ['separate', 'shared', 'accessor']) {
        const host = document.body.appendChild(document.createElement('main'))
        host.style.width = '360px'
        const options = { name: 'first', selector: '.card', scale: .8, opacity: .5, offset: 16 }
        const secondOptions = { name: 'second', selector: '.caption', scale: .6, opacity: .3, offset: 24 }
        let reads = 0
        const first = createFocusEffect(mode === 'accessor' ? {
          ...options, get selector() { return ++reads === 1 ? '.card' : '.caption' },
        } : options)
        const second = createFocusEffect(mode === 'shared' ? Object.assign(options, secondOptions) : secondOptions)
        const carousel = new Carousel(host, [0, 1, 2].map(index => ({
          content: `<article class="card" style="opacity:.25">Card ${index}</article><small class="caption" style="opacity:.33">Caption ${index}</small>`,
        })), { transitionDuration: 0 })
        const errors = []
        carousel.on('effect:error', ({ name }) => errors.push(name))
        const read = element => [element.style.scale, element.style.opacity, element.style.translate]
        const currentInactive = () => {
          const slide = carousel.getSlideElement(carousel.getIndex() === 0 ? 1 : 0)
          return [read(slide.querySelector('.card')), read(slide.querySelector('.caption'))]
        }
        try {
          carousel.use(first)
          carousel.use(second)
          const initial = currentInactive()
          carousel.next()
          const afterNavigation = currentInactive()
          const removedSecond = carousel.unuse(second.name)
          const surviving = currentInactive()
          const slide = carousel.getSlideElement(0)
          const oldCard = slide.querySelector('.card')
          oldCard.className = 'former-card'
          const newCard = slide.appendChild(document.createElement('article'))
          newCard.className = 'card'
          newCard.style.opacity = '.41'
          carousel.next()
          const afterDomChange = [read(oldCard), read(newCard), read(slide.querySelector('.caption'))]
          const removedFirst = carousel.unuse(first.name)
          const restored = [read(oldCard), read(newCard), read(slide.querySelector('.caption'))]
          results.push({ mode, reads, initial, afterNavigation, removedSecond, surviving, afterDomChange, removedFirst, restored, errors })
        } finally { carousel.destroy(); host.remove() }
      }
      return results
    }, entry)
    expect(results).toEqual(['separate', 'shared', 'accessor'].map(mode => ({
      mode, reads: mode === 'accessor' ? 1 : 0,
      initial: [['0.8', '0.5', '0px 16px'], ['0.6', '0.3', '0px 24px']],
      afterNavigation: [['0.8', '0.5', '0px 16px'], ['0.6', '0.3', '0px 24px']],
      removedSecond: true,
      surviving: [['0.8', '0.5', '0px 16px'], ['', '0.33', '']],
      afterDomChange: [['', '0.25', ''], ['0.8', '0.5', '0px 16px'], ['', '0.33', '']],
      removedFirst: true,
      restored: [['', '0.25', ''], ['', '0.41', ''], ['', '0.33', '']],
      errors: [],
    })))
  })
}
