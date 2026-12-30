import { test, expect } from '@playwright/test'

for (const method of ['create', 'render', 'destroy']) {
  test(`a promise from transition ${method} stays inside the transition error boundary`, async ({ page }) => {
    await page.route('**/__transition_contract__', route => route.fulfill({
      contentType: 'text/html', body: `<!doctype html>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
    }))
    await page.goto('/__transition_contract__')
    const result = await page.evaluate(async method => {
      const { Carousel } = await import('/src/index.js')
      const unhandled = []
      const onUnhandled = event => {
        unhandled.push(event.reason.message)
        event.preventDefault()
      }
      window.addEventListener('unhandledrejection', onUnhandled)
      const host = document.createElement('div')
      host.style.width = '400px'
      document.body.append(host)
      let destroyed = 0
      const reject = () => Promise.reject(new Error(`asynchronous ${method} failure`))
      const transition = {
        name: `async-${method}`,
        create() {
          if (method === 'create') return reject()
          return {
            render() { if (method === 'render') return reject() },
            destroy() { destroyed++; if (method === 'destroy') return reject() },
          }
        },
      }
      const carousel = new Carousel(host, [{ content: 'A' }, { content: 'B' }],
        { transition, transitionDuration: 30 })
      const errors = []
      carousel.on('transition:error', value => errors.push({ name: value.name, message: value.error.message }))
      try {
        const completed = new Promise(resolve => carousel.once('transition:end', resolve))
        carousel.next()
        await completed
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const index = carousel.getIndex()
        const overlays = host.querySelectorAll('.carousel__transition').length
        carousel.update({ transition: 'slide', transitionDuration: 0 })
        carousel.prev()
        return { errors, unhandled, destroyed, index, overlays, nextIndex: carousel.getIndex() }
      } finally {
        carousel.destroy()
        host.remove()
        window.removeEventListener('unhandledrejection', onUnhandled)
      }
    }, method)
    expect(result.unhandled).toEqual([])
    expect(result.errors).toEqual([{ name: `async-${method}`,
      message: `Carousel: transition ${method}() must be synchronous` }])
    expect(result.destroyed).toBe(method === 'create' ? 0 : 1)
    expect(result.index).toBe(1)
    expect(result.overlays).toBe(0)
    expect(result.nextIndex).toBe(0)
  })
}

for (const kind of ['cover', 'surfaces']) {
  for (const [action, read] of [['update', 2], ['update', 3], ['destroy', 2], ['destroy', 3], ['control', 0]]) {
    test(`${kind} render lookup retains its current owner (${action}, read ${read})`, async ({ page }) => {
      await page.route('**/__transition_contract__', route => route.fulfill({
        contentType: 'text/html', body: `<!doctype html>
          <link rel="stylesheet" href="/styles/carousel.css">
          <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
      }))
      await page.goto('/__transition_contract__')
      const result = await page.evaluate(async ({ kind, action, read }) => {
        const { Carousel } = await import('/src/index.js')
        const host = document.createElement('div')
        host.style.cssText = 'width:400px;height:220px'
        document.body.append(host)
        let reads = 0
        let retired = false
        let staleRenders = 0
        let disposals = 0
        let receiver = true
        let instance, layer, carousel
        const progress = []
        const errors = []
        const completions = []
        let settle
        const settled = new Promise(resolve => { settle = resolve })
        const create = context => {
          layer = context.container
          instance = {
            get render() {
              if (++reads === read) {
                retired = true
                if (action === 'update') carousel.update({ gap: 17, transition: 'slide', transitionDuration: 0 })
                else carousel.destroy()
                settle()
              }
              return function (value) {
                receiver &&= this === instance
                if (retired) staleRenders++
                progress.push(value)
              }
            },
            destroy() { receiver &&= this === instance; disposals++ },
          }
          return instance
        }
        const transition = kind === 'cover'
          ? { name: 'accessor-cover', create }
          : { name: 'accessor-surfaces', kind: 'surfaces', createSurfaces: create }
        carousel = new Carousel(host, [0, 1, 2].map(n => ({
          content: `<article style="height:120px">Slide ${n}</article>`,
        })), { transition, transitionDuration: 60 })
        carousel.on('transition:error', value => errors.push(value.error.message))
        carousel.on('transition:end', value => {
          completions.push(value.index)
          if (action === 'control') settle()
        })
        try {
          carousel.next()
          await settled
          await new Promise(resolve => requestAnimationFrame(resolve))
          const snapshot = { reads, disposals, staleRenders, receiver, progress: [...progress],
            errors: [...errors], completions: [...completions], attached: layer.isConnected,
            overlays: host.querySelectorAll('.carousel__transition').length,
            index: action === 'destroy' ? null : carousel.getIndex() }
          if (action !== 'destroy') {
            carousel.update({ transition: 'slide', transitionDuration: 0 })
            carousel.goTo(2)
            snapshot.retry = carousel.getIndex()
          }
          return snapshot
        } finally { carousel.destroy(); host.remove() }
      }, { kind, action, read })
      expect(result.disposals).toBe(1)
      expect(result.staleRenders).toBe(0)
      expect(result.receiver).toBe(true)
      expect(result.errors).toEqual([])
      expect(result.attached).toBe(false)
      expect(result.overlays).toBe(0)
      if (action === 'control') {
        expect(result.progress[0]).toBe(0)
        expect(result.progress.at(-1)).toBe(1)
        if (kind === 'cover') expect(result.progress).toContain(0.5)
        expect(result.completions).toEqual([1])
        expect(result.index).toBe(1)
        expect(result.retry).toBe(2)
      } else {
        expect(result.reads).toBe(read)
        expect(result.completions).toEqual([])
        if (action === 'update') {
          expect(result.index).toBe(0)
          expect(result.retry).toBe(2)
        }
      }
    })
  }
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`decorative transition setup accessor failures settle and unlock navigation (${entry})`, async ({ page }) => {
    await page.route('**/__transition_setup_error__', route => route.fulfill({
      contentType: 'text/html', body: `<!doctype html>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
    }))
    await page.goto('/__transition_setup_error__')
    const results = await page.evaluate(async entry => {
      const { Carousel } = await import(entry)
      const results = []
      for (const kind of ['cover', 'surfaces']) for (const stage of ['lookup', 'construction', 'name']) {
        const host = document.createElement('main')
        host.style.width = '400px'
        document.body.append(host)
        let armed = false, reads = 0, creates = 0
        const failure = new Error('setup accessor')
        const create = () => { creates++; return { render() {} } }
        const definition = {
          kind,
          get name() {
            if (armed && (stage === 'name' || stage === 'construction' && ++reads === 3)) throw failure
            return 'setup-' + kind
          },
          get [kind === 'cover' ? 'create' : 'createSurfaces']() {
            if (armed && stage === 'lookup') throw failure
            return create
          },
        }
        const carousel = new Carousel(host, ['A','B','C'].map(content => ({ content })), {
          transition: definition, transitionDuration: 60, loop: true,
        })
        const events = []
        carousel.on('transition:error', ({ name, error }) => events.push(['error', name, error === failure]))
        carousel.on('transition:end', ({ index }) => events.push(['end', index]))
        carousel.on('slide:change', ({ index }) => events.push(['change', index]))
        let thrown = null
        try {
          armed = true
          try { carousel.next() } catch (error) { thrown = error === failure }
          const initial = {
            index: carousel.getIndex(), phase: carousel.getRenderState().phase,
            events: [...events], overlays: host.querySelectorAll('.carousel__transition').length,
            creates,
          }
          armed = false
          const settled = new Promise(resolve => carousel.once('transition:end', resolve))
          carousel.next()
          await Promise.race([settled, new Promise(resolve => setTimeout(resolve, 300))])
          results.push({ kind, stage, thrown, initial,
            retry: { index: carousel.getIndex(), events: events.slice(initial.events.length), creates,
              overlays: host.querySelectorAll('.carousel__transition').length },
          })
        } finally { carousel.destroy(); host.remove() }
      }
      return results
    }, entry)
    for (const { kind, stage, thrown, initial, retry } of results) {
      expect(thrown, kind + ':' + stage).toBeNull()
      expect(initial).toEqual({ index: 1, phase: 'idle',
        events: [['error', stage === 'name' ? 'custom' : 'setup-' + kind, true], ['end', 1], ['change', 1]], overlays: 0, creates: 0 })
      expect(retry).toEqual({ index: 2, events: [['end', 2], ['change', 2]], creates: 1, overlays: 0 })
    }
  })
}

for (const entry of ['/src/index.js', '/dist/src/index.js']) {
  test(`decorative transition setup does not revive a navigation retired by accessors (${entry})`, async ({ page }) => {
    await page.route('**/__transition_setup_reentry__', route => route.fulfill({
      contentType: 'text/html', body: `<!doctype html>
        <link rel="stylesheet" href="/styles/carousel.css">
        <script type="importmap">{"imports":{"@shelamkoff/event-bus":"/demo-assets/event-bus/index.js"}}</script>`,
    }))
    await page.goto('/__transition_setup_reentry__')
    const results = await page.evaluate(async entry => {
      const { Carousel } = await import(entry)
      const results = []
      for (const kind of ['cover', 'surfaces']) for (const stage of ['lookup', 'construction']) {
        for (const replacement of ['update', 'destroy']) {
          const host = document.createElement('main')
          host.style.width = '400px'
          document.body.append(host)
          const events = []
          let carousel, armed = false, reads = 0, retired = false, creations = 0
          const retire = () => {
            if (retired) return
            retired = true
            if (replacement === 'update') carousel.update({ transition: 'slide', transitionDuration: 0 })
            else carousel.destroy()
          }
          const create = () => { creations++; return { render() {} } }
          const definition = {
            kind,
            get name() {
              if (armed && stage === 'construction' && ++reads === 3) retire()
              return 'retiring-' + kind
            },
            get [kind === 'cover' ? 'create' : 'createSurfaces']() {
              if (armed && stage === 'lookup') retire()
              return create
            },
          }
          carousel = new Carousel(host, [{ content: 'A' }, { content: 'B' }, { content: 'C' }], {
            transition: definition, transitionDuration: 60,
          })
          carousel.on('transition:error', ({ error }) => events.push(['error', error.message]))
          carousel.on('transition:end', ({ index }) => events.push(['end', index]))
          carousel.on('slide:change', ({ index }) => events.push(['change', index]))
          try {
            armed = true
            carousel.next()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const state = {
              retired, creations, events: [...events], overlays: host.querySelectorAll('.carousel__transition').length,
              destroyed: !host.querySelector('.carousel'),
            }
            if (replacement === 'update') {
              carousel.goTo(2)
              state.retry = { index: carousel.getIndex(), events: events.slice(state.events.length) }
            }
            results.push({ kind, stage, replacement, state })
          } finally { carousel.destroy(); host.remove() }
        }
      }
      return results
    }, entry)
    for (const { kind, stage, replacement, state } of results) {
      expect(state, kind + ':' + stage + ':' + replacement).toEqual({
        retired: true, creations: 0, events: [], overlays: 0, destroyed: replacement === 'destroy',
        ...(replacement === 'update' ? { retry: { index: 2, events: [['end', 2], ['change', 2]] } } : {}),
      })
    }
  })
}
