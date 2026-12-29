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
