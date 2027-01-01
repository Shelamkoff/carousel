import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/__decorative_snapshots__', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><link rel="stylesheet" href="/styles/carousel.css">
      <style>snapshot-app { display:block; width:140px; height:40px; background:rgb(12,34,56) }</style>
      <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
  }))
  await page.goto('/__decorative_snapshots__')
})

for (const mode of ['loop', 'surface']) {
  test(`${mode} copies never construct another custom app or iframe document`, async ({ page }) => {
    const result = await page.evaluate(async mode => {
      const { Carousel } = await import('/src/index.js')
      const { SurfaceTransition } = await import('/src/transitions/SurfaceTransition.js')
      let apps = 0
      let buttons = 0
      let late = 0
      window.iframeInstances = 0
      customElements.define('snapshot-app', class extends HTMLElement {
        constructor() { super(); apps++; this.attachShadow({ mode: 'closed' }).textContent = 'Private app' }
      })
      customElements.define('snapshot-button', class extends HTMLButtonElement {
        constructor() { super(); buttons++ }
      }, { extends: 'button' })
      let loaded
      const make = () => {
        const article = document.createElement('article')
        const app = document.createElement('snapshot-app')
        app.textContent = 'Light DOM'
        const button = document.createElement('button', { is: 'snapshot-button' })
        // The custom-element identity survives removal of the serialized attr.
        button.removeAttribute('is')
        button.textContent = 'Native presentation'
        const iframe = document.createElement('iframe')
        iframe.width = '170'; iframe.height = '70'
        loaded = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }))
        iframe.srcdoc = '<script>parent.iframeInstances++<\/script>'
        article.append(app, button, iframe, document.createElement('snapshot-late'))
        return article
      }
      const host = document.createElement('div')
      host.style.cssText = 'width:400px;height:180px;position:relative'
      document.body.append(host)
      let carousel
      let owner
      let surface
      let track
      const captureSurface = () => {
        owner = new SurfaceTransition(host, { kind: 'surfaces', name: 'singleton', createSurfaces({ from }) {
          surface = from
          return { render() {} }
        } }, { fromElement: track.children[0], toElement: track.children[1], trackElement: track,
          fromIndex: 0, toIndex: 1, direction: 1, orientation: 'horizontal', viewportSize: 400 })
        owner.initialize()
      }
      try {
        if (mode === 'loop') {
          carousel = new Carousel(host, [{ content: make }], { loop: true, slidesPerView: 2, transitionDuration: 0 })
        } else {
          track = document.createElement('div')
          const from = document.createElement('div'), to = document.createElement('div')
          from.append(make()); to.textContent = 'Destination'; track.append(from, to); host.append(track)
          captureSurface()
        }
        await loaded
        customElements.define('snapshot-late', class extends HTMLElement {
          constructor() { super(); late++ }
        })
        const inspect = () => {
          const copy = mode === 'loop' ? host.querySelector('[data-carousel-copy]') : surface
          const app = copy.querySelector('[data-carousel-snapshot=custom-element]')
          const frame = copy.querySelector('[data-carousel-snapshot=embedded]')
          const bounds = frame.getBoundingClientRect()
          return { apps, buttons, late, iframes: window.iframeInstances,
            customTags: copy.querySelectorAll('snapshot-app,snapshot-late,[is]').length,
            browsingContexts: copy.querySelectorAll('iframe,object,embed').length,
            lightContent: app.textContent, hostStyle: [app.style.display, app.style.width, app.style.height, app.style.backgroundColor],
            embeddedSize: [frame.style.width, frame.style.height], embeddedBounds: [bounds.width, bounds.height], inert: copy.inert }
        }
        const initial = inspect()
        if (mode === 'loop') carousel.update({ gap: 8 })
        else { owner.destroy(); captureSurface() }
        const rebuilt = inspect()
        if (mode === 'loop') { carousel.refresh(0); await loaded }
        return { initial, rebuilt, refreshed: inspect() }
      } finally { carousel?.destroy(); owner?.destroy(); host.remove() }
    }, mode)
    const expected = { apps: 1, buttons: 1, late: 1, iframes: 1, customTags: 0, browsingContexts: 0,
      lightContent: 'Light DOM', hostStyle: ['block', '140px', '40px', 'rgb(12, 34, 56)'],
      embeddedSize: ['170px', '70px'], embeddedBounds: [174, 74], inert: true }
    expect(result.initial).toEqual(expected)
    expect(result.rebuilt).toEqual(expected)
    expect(result.refreshed).toEqual(mode === 'loop' ? { ...expected, apps: 2, buttons: 2, late: 2, iframes: 2 } : expected)
  })
}

test('loop snapshots capture native state and SVG references without running copied media or handlers', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Carousel } = await import('/src/index.js')
    const form = document.createElement('form')
    form.style.width = '400px'; document.body.append(form)
    const article = document.createElement('article')
    article.innerHTML = `<input id="live-input" name="field" value="initial" onclick="window.copiedHandler = true">
      <label for="live-input">Field</label><select multiple name="choice"><option>A</option><option>B</option><option>C</option></select>
      <canvas width="2" height="2"></canvas>
      <svg width="20" height="20"><defs><linearGradient id="loop-paint"><stop stop-color="red"/></linearGradient></defs><rect width="20" height="20" fill="url(#loop-paint)"/></svg>
      <video autoplay src="data:video/mp4,"><source src="data:video/mp4,"><track src="data:text/vtt,"></video>
      <audio autoplay src="data:audio/wav,"><source src="data:audio/wav,"></audio>`
    article.querySelector('input').value = 'Current value'
    article.querySelector('select').options[0].selected = true
    article.querySelector('select').options[2].selected = true
    article.querySelector('canvas').getContext('2d').fillStyle = 'rgb(12,34,56)'
    article.querySelector('canvas').getContext('2d').fillRect(0, 0, 2, 2)
    const carousel = new Carousel(form, [{ content: () => article }], { loop: true, transitionDuration: 0 })
    try {
      carousel.getSlideElement(0).id = 'live-wrapper'
      article.querySelector('input').setAttribute('aria-controls', 'live-wrapper')
      carousel.refresh(0)
      const copy = form.querySelector('[data-carousel-copy]')
      const input = copy.querySelector('input')
      input.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return { value: input.value, selected: [...copy.querySelector('select').selectedOptions].map(node => node.textContent),
        pixel: [...copy.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data],
        label: copy.querySelector('label').htmlFor === input.id && input.id !== 'live-input',
        wrapperReference: input.getAttribute('aria-controls') === copy.id && copy.id !== 'live-wrapper',
        paint: copy.querySelector('rect').getAttribute('fill') === `url(#${copy.querySelector('linearGradient').id})`,
        silentMedia: [...copy.querySelectorAll('video,audio')].every(node => !node.autoplay && !node.hasAttribute('src') && node.preload === 'none'),
        mediaSources: copy.querySelectorAll('source,track').length, copiedHandler: !!window.copiedHandler,
        form: [...new FormData(form)] }
    } finally { carousel.destroy(); form.remove() }
  })
  expect(result).toEqual({ value: 'Current value', selected: ['A', 'C'], pixel: [12, 34, 56, 255], label: true,
    wrapperReference: true, paint: true, silentMedia: true, mediaSources: 0, copiedHandler: false,
    form: [['field', 'Current value'], ['choice', 'A'], ['choice', 'C']] })
})

for (const entry of ['/src/index.js', '/dist/src/index.js']) for (const mode of ['surface', 'loop']) {
  test(`decorative ${mode} snapshots restore both scroll axes immediately despite smooth CSS (${entry})`, async ({ page }) => {
    const result = await page.evaluate(async ({ entry, mode }) => {
      const { Carousel } = await import(entry)
      const results = []
      if (mode === 'loop') customElements.define('scroll-snapshot-card', class extends HTMLElement {
        connectedCallback() {
          // refresh() deliberately remounts the factory result. Establish the
          // new live scroll state before the core captures it, instead of
          // assuming that native scroll offsets survive disconnection.
          if (!this.scrollOnConnect) return
          const [outer, inner] = [this.querySelector('.outer-scroll'), this.querySelector('.inner-scroll')]
          outer.scrollTo({ ...this.scrollOnConnect[0], behavior: 'instant' })
          inner.scrollTo({ ...this.scrollOnConnect[1], behavior: 'instant' })
        }
      })
      for (const behavior of ['smooth', 'auto']) for (const direction of ['ltr', 'rtl']) {
        const host = document.body.appendChild(document.createElement('main'))
        host.style.width = '500px'
        const card = document.createElement(mode === 'loop' ? 'scroll-snapshot-card' : 'article')
        card.innerHTML = `<div class="outer-scroll" dir="${direction}" style="width:180px;height:90px;overflow:auto;scroll-behavior:${behavior}">
          <div style="width:980px;height:700px;padding-top:100px"><div class="inner-scroll" dir="${direction}" style="width:130px;height:60px;overflow:auto;scroll-behavior:${behavior}">
            <div style="width:600px;height:500px;background:linear-gradient(red,blue)"></div></div></div></div>`
        let surfaces
        const transition = { kind: 'surfaces', name: 'scroll-probe', createSurfaces(context) {
          surfaces = context; return { render() {} }
        } }
        const carousel = new Carousel(host, [{ id: 'card', content: () => card }, { id: 'next', content: 'next' }],
          { loop: mode === 'loop', transition: mode === 'surface' ? transition : 'slide', transitionDuration: 10000 })
        try {
          const original = carousel.getSlideElement(0)
          const outer = card.querySelector('.outer-scroll'), inner = card.querySelector('.inner-scroll')
          const sign = direction === 'rtl' ? -1 : 1
          const read = root => [root.querySelector('.outer-scroll'), root.querySelector('.inner-scroll')].map(node =>
            ({ position: [node.scrollLeft, node.scrollTop], behavior: getComputedStyle(node).scrollBehavior }))
          outer.scrollTo({ left: 250 * sign, top: 160, behavior: 'instant' })
          inner.scrollTo({ left: 100 * sign, top: 80, behavior: 'instant' })
          const before = read(original)
          if (mode === 'surface') carousel.goTo(1)
          else carousel.update({ slidesPerView: 2 })
          const copy = mode === 'surface' ? surfaces.from : host.querySelector('[data-carousel-copy][data-index="0"]')
          const immediate = read(copy)
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const following = read(copy)
          const source = read(original)
          const owned = carousel.getSlideElement(0) === original && original.firstChild === card
          results.push({ behavior, direction, before, immediate, following, source, inert: copy.inert, owned })
          if (mode === 'loop') {
            card.scrollOnConnect = [{ left: 150 * sign, top: 100 }, { left: 90 * sign, top: 70 }]
            carousel.refresh(0)
            const captured = read(original)
            if (captured[0].position[0] !== 150 * sign || captured[1].position[1] !== 70) throw new Error('Refresh fixture did not establish new live scroll positions')
            const refreshed = read(copy)
            results.push({ behavior, direction, before: captured, immediate: refreshed,
              following: refreshed, source: read(original), inert: copy.inert,
              owned: carousel.getSlideElement(0) === original && original.firstChild === card })
          }
        } finally { carousel.destroy(); host.remove() }
      }
      return results
    }, { entry, mode })
    for (const sample of result) {
      const label = JSON.stringify(sample)
      expect(sample.before[0].position[0], label).not.toBe(0)
      expect(sample.before[0].position[1], label).toBeGreaterThan(0)
      expect(sample.before[1].position[0], label).not.toBe(0)
      expect(sample.before[1].position[1], label).toBeGreaterThan(0)
      expect(sample.immediate, label).toEqual(sample.before)
      expect(sample.following, label).toEqual(sample.before)
      expect(sample.source, label).toEqual(sample.before)
      expect(sample.inert && sample.owned, label).toBe(true)
    }
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) for (const mode of ['surface', 'loop']) {
  test(`decorative ${mode} snapshots pin a decoded picture choice and its sizing (${entry})`, async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
    for (const profile of ['fallback', 'density', 'width', 'ambiguous', 'malformed', 'unloaded']) {
      const initialScheme = ['density', 'width'].includes(profile) ? 'dark' : 'light'
      await page.emulateMedia({ colorScheme: initialScheme })
      const before = await page.evaluate(async ({ entry, mode, profile }) => {
        const { Carousel, createSurfaceCrossfade } = await import(entry)
        const host = document.createElement('main')
        host.style.width = '380px'
        document.body.append(host)
        const url = (color, width, height) => {
          const canvas = document.createElement('canvas')
          canvas.width = width; canvas.height = height
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = color; ctx.fillRect(0, 0, width, height)
          return canvas.toDataURL()
        }
        const red = url('red', 100, 50), blue = url('blue', 400, 200)
        const article = document.createElement('article')
        article.style.cssText = 'height:140px;overflow:hidden'
        const picture = document.createElement('picture')
        const source = document.createElement('source')
        source.media = ['ambiguous', 'malformed'].includes(profile) ? 'all' : '(prefers-color-scheme: dark)'
        source.srcset = profile === 'width' ? blue + ' 400w' : profile === 'density' ? blue + ' 2x'
          : profile === 'ambiguous' ? red : profile === 'malformed' ? blue + ' 1q' : blue
        if (profile === 'width') source.sizes = '160px'
        source.setAttribute('width', '120')
        source.setAttribute('height', '60')
        const image = document.createElement('img')
        image.setAttribute('width', '80')
        image.setAttribute('height', '40')
        if (profile !== 'unloaded') image.src = red
        else source.media = 'not all'
        picture.append(source, image); article.append(picture)
        const carousel = new Carousel(host, [{ content: () => article }, ...(mode === 'surface' ? [{ content: '<div style="height:140px">B</div>' }] : [])], {
          loop: mode === 'loop', transition: mode === 'surface' ? createSurfaceCrossfade() : 'slide', transitionDuration: 1000,
        })
        if (profile !== 'unloaded') await image.decode()
        const originalSource = source.outerHTML
        if (mode === 'surface') carousel.next()
        else carousel.refresh(0)
        const copy = host.querySelector(mode === 'surface' ? '.carousel__surface--from img' : '[data-carousel-copy] img')
        const copySource = copy.parentElement.querySelector('source')
        if (profile !== 'unloaded') await copy.decode()
        const read = img => {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
          const ctx = canvas.getContext('2d')
          const pixel = img.naturalWidth > 0 ? (ctx.drawImage(img, 0, 0, 1, 1), [...ctx.getImageData(0, 0, 1, 1).data]) : null
          return { src: img.currentSrc, pixel, natural: [img.naturalWidth, img.naturalHeight],
            box: [img.getBoundingClientRect().width, img.getBoundingClientRect().height] }
        }
        window.pictureSnapshot = { carousel, host, copy, copySource, image, source, originalSource, read, red, blue }
        return { original: read(image), copy: read(copy), copiedCandidate: copySource.getAttribute('srcset'), originalCandidate: source.getAttribute('srcset') }
      }, { entry, mode, profile })
      try {
        expect(before.copy, profile + ' initial visual state').toEqual(before.original)
        if (['ambiguous', 'malformed', 'unloaded'].includes(profile)) {
          expect(before.copiedCandidate, profile + ' fallback candidate').toBe(before.originalCandidate)
          continue
        }
        await page.emulateMedia({ colorScheme: initialScheme === 'light' ? 'dark' : 'light' })
        await page.waitForFunction(before => pictureSnapshot.image.currentSrc !== before, before.original.src)
        const after = await page.evaluate(async () => {
          const f = pictureSnapshot
          await f.image.decode(); await f.copy.decode()
          return { original: f.read(f.image), copy: f.read(f.copy), unchangedSource: f.source.outerHTML === f.originalSource,
            sameSnapshot: f.copy.isConnected, phase: f.carousel.getRenderState().phase }
        })
        expect(after.original.src, profile + ' live responsive selection').not.toBe(before.original.src)
        expect(after.copy, profile + ' captured resource and art direction').toEqual(before.original)
        expect(after).toMatchObject({ unchangedSource: true, sameSnapshot: true, phase: mode === 'surface' ? 'animation' : 'idle' })
      } finally {
        await page.evaluate(() => { pictureSnapshot.carousel.destroy(); pictureSnapshot.host.remove() })
      }
    }
  })
}

for (const scope of ['main', 'open', 'closed']) {
  for (const profile of [
    { mode: 'loop', detached: false, forced: false },
    { mode: 'surface', detached: false, forced: false },
    { mode: 'loop', detached: false, forced: true },
    { mode: 'surface', detached: false, forced: true },
    { mode: 'loop', detached: true, forced: false },
  ]) {
    const { mode, detached, forced } = profile
    test(`decorative IDs remain local across independent copies (${scope}, ${mode}, detached=${detached}, collision=${forced})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
      const before = await page.evaluate(async ({ scope, mode, detached, forced }) => {
        const [source, distribution, css] = await Promise.all([
          import('/src/index.js'), import('/dist/src/index.js'), fetch('/styles/carousel.css').then(response => response.text()),
        ])
        const wrapper = document.body.appendChild(document.createElement('div'))
        const tree = scope === 'main' ? wrapper : wrapper.attachShadow({ mode: scope })
        const style = tree.appendChild(document.createElement('style')); style.textContent = css
        const hosts = [document.createElement('main'), document.createElement('main')]
        if (!detached) tree.append(...hosts)
        const getRandomValues = crypto.getRandomValues
        let entropyCalls = 0
        if (forced) crypto.getRandomValues = array => { entropyCalls++; return array.fill(12345) }
        const owners = [], originals = []
        try {
          for (const [i, pkg] of [source, distribution].entries()) {
            const host = hosts[i]; host.style.cssText = 'width:360px;margin:12px'
            const card = document.createElement('article')
            card.style.height = '90px'
            card.innerHTML = `<svg style="display:block" width="40" height="40"><defs><linearGradient id="paint-${i}"><stop stop-color="${i ? 'blue' : 'red'}"/></linearGradient></defs><rect width="40" height="40" fill="url(#paint-${i})"/></svg><label for="field-${i}">Field</label><input id="field-${i}" value="${i}" style="width:60px">`
            originals.push(card)
            const carousel = new pkg.Carousel(host, [{ content: () => card }, ...(mode === 'surface' ? [{ content: '<div style="height:90px">B</div>' }] : [])], {
              loop: mode === 'loop', slidesPerView: mode === 'loop' ? 2 : 1,
              transition: mode === 'surface' ? pkg.createSurfaceCrossfade() : 'slide', transitionDuration: 1000,
            })
            owners.push(carousel)
            if (mode === 'surface') carousel.next()
          }
        } finally { if (forced) crypto.getRandomValues = getRandomValues }
        const selector = mode === 'surface' ? '.carousel__surface--from' : '[data-carousel-copy]'
        const copies = hosts.map(host => host.querySelector(selector))
        window.decorativeIdFixture = { tree, wrapper, hosts, owners, originals, selector, copies }
        if (detached) tree.append(...hosts)
        return { ids: copies.map(copy => copy.querySelector('input').id), entropyCalls }
      }, { scope, ...profile })
      try {
        expect(new Set(before.ids).size).toBe(2)
        if (forced) expect(before.entropyCalls).toBe(2)
        await page.clock.runFor(64)
        const result = await page.evaluate(() => {
          const f = decorativeIdFixture, lookup = id => f.tree.getElementById?.(id) ?? document.getElementById(id)
          const cards = f.hosts.map(host => host.querySelector(f.selector))
          const copies = cards.map((copy, i) => {
            const input = copy.querySelector('input'), label = copy.querySelector('label'), gradient = copy.querySelector('linearGradient')
            const rect = copy.querySelector('rect'), r = rect.getBoundingClientRect()
            return { id: input.id, gradientId: gradient.id, labelOwn: label.control === input,
              gradientOwn: lookup(gradient.id) === gradient, localFill: rect.getAttribute('fill') === `url(#${gradient.id})`,
              originalIds: [f.originals[i].querySelector('input').id, f.originals[i].querySelector('linearGradient').id],
              originalLabel: f.originals[i].querySelector('label').control === f.originals[i].querySelector('input'),
              inert: copy.inert, same: copy === f.copies[i], value: input.value,
              point: { x: Math.floor(r.x + r.width / 2), y: Math.floor(r.y + r.height / 2), width: 1, height: 1 },
            }
          })
          return copies
        })
        expect(new Set(result.flatMap(copy => [copy.id, copy.gradientId])).size).toBe(4)
        for (const [index, copy] of result.entries()) {
          expect(copy).toMatchObject({ labelOwn: true, gradientOwn: true, localFill: true, originalLabel: true,
            originalIds: [`field-${index}`, `paint-${index}`], inert: true, value: String(index) })
          if (detached) expect(copy.same).toBe(true)
          const screenshot = await page.screenshot({ clip: copy.point })
          const pixel = await page.evaluate(async data => {
            const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode()
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
            const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0)
            return [...ctx.getImageData(0, 0, 1, 1).data]
          }, screenshot.toString('base64'))
          // The surface uses a real fade at this clock position, so its
          // outgoing color has a small opacity reduction; the dominant
          // channel must still be the original slide's gradient, not another.
          expect(pixel[index === 0 ? 0 : 2]).toBeGreaterThan(220)
          expect(pixel[index === 0 ? 2 : 0]).toBeLessThan(30)
        }
      } finally {
        await page.evaluate(() => { decorativeIdFixture.owners.forEach(owner => owner.destroy()); decorativeIdFixture.wrapper.remove() })
      }
    })
  }
}
