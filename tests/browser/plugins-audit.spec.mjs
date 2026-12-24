import { test, expect } from '@playwright/test'

test('swipe preserves ordinary clicks and suppresses clicks after dragging a slide', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/tests/browser/lifecycle.html')
  await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
  await page.evaluate(async () => {
    const { Carousel, createSwipe } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '600px'
    document.body.appendChild(host)
    const content = document.createElement('div')
    content.style.padding = '20px 240px'
    const link = document.createElement('a')
    link.id = 'audit-slide-link'
    link.href = '#audit-target'
    link.textContent = 'Slide link'
    const button = document.createElement('button')
    button.id = 'audit-slide-button'
    button.type = 'button'
    button.textContent = 'Slide button'
    window.__auditClicks = { link: 0, button: 0 }
    window.__auditPointerClicks = 0
    host.addEventListener('click', event => {
      if (event.detail > 0) window.__auditPointerClicks++
    })
    link.addEventListener('click', event => {
      event.preventDefault()
      window.__auditClicks.link++
    })
    button.addEventListener('click', () => { window.__auditClicks.button++ })
    content.append(link, button)
    window.__auditCarousel = new Carousel(host, [
      { content: () => content },
      { content: 'Second slide' },
      { content: 'Third slide' },
    ], { transitionDuration: 0, plugins: [createSwipe({ mouse: true })] })
  })
  await page.locator('#audit-slide-link').click()
  await page.locator('#audit-slide-button').click()
  expect(await page.evaluate(() => window.__auditClicks)).toEqual({ link: 1, button: 1 })
  expect(await page.evaluate(() => window.__auditCarousel.getIndex())).toBe(0)
  const link = await page.locator('#audit-slide-link').boundingBox()
  const startX = link.x + link.width / 2
  const startY = link.y + link.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX - 180, startY, { steps: 6 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.__auditCarousel.getIndex())).toBe(1)
  expect(await page.evaluate(() => window.__auditClicks)).toEqual({ link: 1, button: 1 })
  expect(await page.evaluate(() => window.__auditPointerClicks)).toBe(2)
  await page.evaluate(() => window.__auditCarousel.destroy())
  expect(errors).toEqual([])
})

test('plugins follow keyboard, pointer and lazy rendering events in the owning iframe', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/tests/browser/lifecycle.html')
  await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
  const result = await page.evaluate(async () => {
    const { Carousel, createSwipe, createKeyboard, createLazyLoad, createParallax } = await import('/src/index.js')
    const frame = document.createElement('iframe')
    frame.style.width = '650px'
    frame.srcdoc = `<!doctype html><link rel="stylesheet" href="${location.origin}/styles/carousel.css"><div id="host" style="width:600px"></div>`
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }))
    document.body.appendChild(frame)
    await loaded
    const documentInFrame = frame.contentDocument
    const windowInFrame = frame.contentWindow
    const host = documentInFrame.querySelector('#host')
    const carousel = new Carousel(host, Array.from({ length: 3 }, (_, i) => ({
      lazy: true,
      content: () => {
        const content = documentInFrame.createElement('div')
        content.style.height = '100px'
        content.textContent = `Slide ${i + 1}`
        return content
      },
    })), {
      transitionDuration: 0,
      plugins: [createLazyLoad({ preload: 0 }), createKeyboard({ scope: 'document' }), createSwipe(), createParallax()],
    })
    const viewport = host.querySelector('.carousel__viewport')
    const pointer = (type, x) => new windowInFrame.PointerEvent(type, {
      pointerId: 1, pointerType: 'touch', isPrimary: true,
      button: 0, clientX: x, clientY: 20, bubbles: true, cancelable: true,
    })
    viewport.dispatchEvent(pointer('pointerdown', 350))
    windowInFrame.dispatchEvent(pointer('pointermove', 50))
    windowInFrame.dispatchEvent(pointer('pointerup', 50))
    const afterSwipe = carousel.getIndex()
    documentInFrame.body.dispatchEvent(new windowInFrame.KeyboardEvent('keydown', {
      key: 'ArrowRight', bubbles: true, cancelable: true,
    }))
    const afterKeyboard = carousel.getIndex()
    const selected = host.querySelector(`[data-index="${afterKeyboard}"]`)
    const lazyRendered = selected.dataset.loaded === 'true'
    const ownerMatches = selected.ownerDocument === documentInFrame
    carousel.destroy()
    const cleaned = host.children.length === 0
    frame.remove()
    return { afterSwipe, afterKeyboard, lazyRendered, ownerMatches, cleaned }
  })
  expect(result).toEqual({ afterSwipe: 1, afterKeyboard: 2, lazyRendered: true, ownerMatches: true, cleaned: true })
  expect(errors).toEqual([])
})

for (const scope of ['container', 'document']) {
  test('keyboard leaves native media controls their navigation keys in ' + scope, async ({ page }) => {
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    const result = await page.evaluate(async scope => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const host = document.body.appendChild(document.createElement('section'))
      host.style.width = '500px'
      const content = document.createElement('div')
      const players = ['video', 'audio'].map(tag => {
        const player = content.appendChild(document.createElement(tag))
        player.controls = true
        player.tabIndex = 0
        return player
      })
      const carousel = new Carousel(host, [{ content: () => content }, { content: 'Next' }], {
        transitionDuration: 0, plugins: [createKeyboard({ scope })],
      })
      const press = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', {
        key, bubbles: true, cancelable: true, composed: true,
      }))
      try {
        const intercepted = []
        for (const player of players) {
          player.focus()
          for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
            if (!press(player, key)) intercepted.push(player.tagName + ':' + key)
          }
        }
        const before = carousel.getIndex()
        const root = host.querySelector('.carousel')
        root.tabIndex = 0
        root.focus()
        const handled = !press(root, 'ArrowRight')
        return { intercepted, before, handled, after: carousel.getIndex() }
      } finally { carousel.destroy() }
    }, scope)
    expect(result).toEqual({ intercepted: [], before: 0, handled: true, after: 1 })
  })
}

for (const mode of ['open', 'closed']) {
  test(`document keyboard scope follows focus in Shadow DOM (${mode})`, async ({ page }) => {
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    await page.evaluate(async mode => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const component = document.body.appendChild(document.createElement('div'))
      const shadow = component.attachShadow({ mode })
      const outside = shadow.appendChild(document.createElement('button'))
      outside.id = 'outside-carousel'
      const host = shadow.appendChild(document.createElement('section'))
      host.style.width = '500px'
      const controls = document.createElement('div')
      controls.appendChild(document.createElement('input')).id = 'slide-editor'
      controls.appendChild(document.createElement('button')).id = 'slide-control'
      window.__shadowCarousel = new Carousel(host, [
        { content: () => controls },
        { content: 'Next' },
      ], { transitionDuration: 0, plugins: [createKeyboard({ scope: 'document' })] })
      window.__focusShadowControl = id => {
        shadow.getElementById(id).focus()
        return shadow.activeElement?.id
      }
    }, mode)

    for (const [id, expectedIndex] of [['outside-carousel', 0], ['slide-editor', 0], ['slide-control', 1]]) {
      expect(await page.evaluate(id => window.__focusShadowControl(id), id)).toBe(id)
      await page.keyboard.press('ArrowRight')
      expect(await page.evaluate(() => window.__shadowCarousel.getIndex())).toBe(expectedIndex)
    }
    await page.evaluate(() => window.__shadowCarousel.destroy())
  })
}

for (const placement of ['inside', 'outside']) {
  test(`document keyboard preserves the input caret with a shadow host ${placement} the carousel`, async ({ page }) => {
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    await page.evaluate(async placement => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const component = document.body.appendChild(document.createElement('div'))
      const outer = component.attachShadow({ mode: 'closed' })
      const nested = document.createElement('div')
      const inner = nested.attachShadow({ mode: 'open' })
      const host = document.createElement('section')
      host.style.width = '500px'
      const controls = document.createElement('div')
      if (placement === 'inside') {
        outer.appendChild(host)
        inner.appendChild(controls)
      } else {
        outer.appendChild(nested)
        inner.appendChild(host)
      }
      const input = controls.appendChild(document.createElement('input'))
      input.value = 'abcd'
      const button = controls.appendChild(document.createElement('button'))
      const carousel = new Carousel(host, [
        { content: () => placement === 'inside' ? nested : controls },
        { content: 'Next' },
      ], { transitionDuration: 0, plugins: [createKeyboard({ scope: 'document' })] })
      input.focus()
      input.setSelectionRange(1, 1)
      window.__shadowControls = { input, button, carousel }
    }, placement)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.insertText('X')
    expect(await page.evaluate(() => window.__shadowControls.input.value)).toBe('abXcd')
    expect(await page.evaluate(() => window.__shadowControls.carousel.getIndex())).toBe(0)
    await page.evaluate(() => window.__shadowControls.button.focus())
    await page.keyboard.press('ArrowRight')
    expect(await page.evaluate(() => window.__shadowControls.carousel.getIndex())).toBe(1)
    await page.evaluate(() => window.__shadowControls.carousel.destroy())
  })
}

for (const kind of ['input', 'textarea', 'contenteditable']) {
  test(`keyboard preserves the caret inside a shadow ${kind} and still navigates from other controls`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    await page.evaluate(async kind => {
      const { Carousel, createKeyboard } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '400px'
      document.body.appendChild(host)
      const component = document.createElement('div')
      component.id = 'audit-shadow-component'
      const shadow = component.attachShadow({ mode: 'open' })
      const editor = document.createElement(kind === 'contenteditable' ? 'div' : kind)
      editor.id = 'audit-shadow-editor'
      if (kind === 'contenteditable') {
        editor.contentEditable = 'true'
        editor.textContent = 'abcd'
      } else {
        editor.value = 'abcd'
      }
      const button = document.createElement('button')
      button.id = 'audit-shadow-control'
      button.type = 'button'
      button.textContent = 'Non-editing control'
      shadow.append(editor, button)
      window.__shadowKeyboardCarousel = new Carousel(host, [
        { content: () => component },
        { content: 'Second slide' },
        { content: 'Third slide' },
      ], { transitionDuration: 0, plugins: [createKeyboard()] })
      editor.focus()
      if (kind === 'contenteditable') {
        document.getSelection().setBaseAndExtent(editor.firstChild, 1, editor.firstChild, 1)
      } else {
        editor.setSelectionRange(1, 1)
      }
    }, kind)

    const readState = () => page.evaluate(kind => {
      const editor = document.querySelector('#audit-shadow-component').shadowRoot.querySelector('#audit-shadow-editor')
      return {
        index: window.__shadowKeyboardCarousel.getIndex(),
        text: kind === 'contenteditable' ? editor.textContent : editor.value,
      }
    }, kind)
    expect(await readState()).toEqual({ index: 0, text: 'abcd' })
    await page.keyboard.press('ArrowRight')
    // Document selection endpoints can be re-scoped outside the shadow tree.
    // Native insertion verifies the actual caret position and editable focus.
    await page.keyboard.insertText('X')
    expect(await readState()).toEqual({ index: 0, text: 'abXcd' })

    await page.locator('#audit-shadow-control').focus()
    await page.keyboard.press('ArrowRight')
    expect(await page.evaluate(() => window.__shadowKeyboardCarousel.getIndex())).toBe(1)
    await page.evaluate(() => window.__shadowKeyboardCarousel.destroy())
    expect(errors).toEqual([])
  })
}

test('lazy loading preserves the newest successful render after a nested update', async ({ page }) => {
  await page.goto('/tests/browser/lifecycle.html')
  await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
  const result = await page.evaluate(async () => {
    const { Carousel, createLazyLoad } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '600px'
    document.body.appendChild(host)
    let carousel
    let calls = 0
    carousel = new Carousel(host, [{ lazy: true, content: () => {
      const version = ++calls
      if (version === 2) carousel.update({ gap: 8 })
      const content = document.createElement('article')
      content.textContent = `Render ${version}`
      return content
    } }], { transitionDuration: 0, plugins: [createLazyLoad({ preload: 0 })] })
    const originalSlide = host.querySelector('.carousel__slide')
    carousel.refresh(0)
    const slide = host.querySelector('.carousel__slide')
    const snapshot = {
      sameElement: slide === originalSlide,
      rendered: slide.dataset.rendered,
      loaded: slide.dataset.loaded,
      text: slide.textContent,
    }
    carousel.destroy()
    host.remove()
    return snapshot
  })
  expect(result).toEqual({ sameElement: true, rendered: 'true', loaded: 'true', text: 'Render 3' })
})

test('fade prepares a distant lazy destination and parallax layer before transition start', async ({ page }) => {
  await page.goto('/tests/browser/lifecycle.html')
  await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
  const result = await page.evaluate(async () => {
    const { Carousel, createLazyLoad, createParallax } = await import('/src/index.js')
    const host = document.createElement('div')
    host.style.width = '400px'
    document.body.appendChild(host)
    const carousel = new Carousel(host, Array.from({ length: 5 }, (_, index) => ({
      lazy: true,
      content: () => {
        const node = document.createElement('article')
        node.textContent = `Slide ${index + 1}`
        return node
      },
    })), {
      transition: 'fade', transitionDuration: 200,
      plugins: [createLazyLoad({ preload: 0 }), createParallax()],
    })
    let snapshot
    carousel.on('transition:start', () => {
      const target = host.querySelector('[data-index="4"]')
      snapshot = {
        loaded: target.dataset.loaded,
        text: target.textContent,
        hasLayer: !!target.querySelector('.carousel__parallax__layer'),
      }
    })
    carousel.goTo(4)
    carousel.destroy()
    host.remove()
    return snapshot
  })
  expect(result).toEqual({ loaded: 'true', text: 'Slide 5', hasLayer: true })
})

for (const action of ['update', 'destroy']) {
  test(`lazy destination ${action} cancels stale navigation before a transition starts`, async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto('/tests/browser/lifecycle.html')
    await expect(page.locator('body')).toHaveAttribute('data-status', 'pass')
    const result = await page.evaluate(async action => {
      const { Carousel, createLazyLoad } = await import('/src/index.js')
      const host = document.createElement('div')
      host.style.width = '400px'
      document.body.appendChild(host)
      let carousel
      let changed = false
      let starts = 0
      carousel = new Carousel(host, Array.from({ length: 4 }, (_, index) => ({
        lazy: true,
        content: () => {
          if (index === 3 && !changed) {
            changed = true
            if (action === 'update') carousel.update({ gap: 8 })
            else carousel.destroy()
          }
          return document.createElement('article')
        },
      })), { transition: 'fade', transitionDuration: 200, plugins: [createLazyLoad({ preload: 0 })] })
      carousel.on('transition:start', () => { starts++ })
      carousel.goTo(3)
      const snapshot = { changed, starts, index: carousel.getIndex(), children: host.children.length }
      carousel.destroy()
      host.remove()
      return snapshot
    }, action)
    expect(result.changed).toBe(true)
    expect(result.starts).toBe(0)
    expect(result.index).toBe(0)
    expect(result.children).toBe(action === 'destroy' ? 0 : 1)
    expect(errors).toEqual([])
  })
}
