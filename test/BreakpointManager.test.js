import test from 'node:test'
import assert from 'node:assert/strict'
import { BreakpointManager } from '../src/BreakpointManager.js'

function installMatchMedia(width) {
  const records = []
  globalThis.window = {
    matchMedia(query) {
      const minWidth = Number(query.match(/(\d+)/)?.[1] ?? 0)
      const listeners = new Set()
      const mql = {
        matches: width >= minWidth,
        addEventListener(_name, listener) { listeners.add(listener) },
        removeEventListener(_name, listener) { listeners.delete(listener) },
      }
      records.push({ query, listeners })
      return mql
    },
  }
  return records
}

test('runtime breakpoint updates replace media queries and resolve new overrides', () => {
  const records = installMatchMedia(900)
  const manager = new BreakpointManager(
    { slidesPerView: 1, breakpoints: { 600: { slidesPerView: 2 } } },
    { 600: { slidesPerView: 2 } },
  )
  assert.equal(manager.resolve().slidesPerView, 2)
  assert.equal(records[0].listeners.size, 1)

  manager.updateBase({ slidesPerView: 1, breakpoints: { 800: { slidesPerView: 4 } } })
  assert.equal(records[0].listeners.size, 0)
  assert.equal(records[1].listeners.size, 1)
  assert.equal(manager.resolve().slidesPerView, 4)

  manager.destroy()
  assert.equal(records[1].listeners.size, 0)
  delete globalThis.window
})

test('partial media query setup is cleaned up and a failed update preserves the old layout', t => {
  const previous = globalThis.window
  const records = installMatchMedia(900)
  t.after(() => {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  const view = {
    matchMedia(query) {
      if (query === '(min-width: 800px)') throw new Error('query unavailable')
      return window.matchMedia(query)
    },
  }
  const broken = { 500: { slidesPerView: 3 }, 800: { slidesPerView: 4 } }
  assert.throws(() => new BreakpointManager({}, broken, view), /query unavailable/)
  assert.equal(records[0].listeners.size, 0)

  const manager = new BreakpointManager({ gap: 8 }, { 600: { slidesPerView: 2 } }, view)
  t.after(() => manager.destroy())
  let changes = 0
  manager.onChange(() => changes++)
  assert.throws(() => manager.updateBase({ gap: 20, breakpoints: broken }), /query unavailable/)
  assert.deepEqual(manager.resolve(), { gap: 8, slidesPerView: 2 })
  assert.equal(records[2].listeners.size, 0)
  for (const listener of records[1].listeners) listener()
  assert.equal(changes, 1)
  manager.updateBase({ gap: 12, breakpoints: { 700: { slidesPerView: 5 } } })
  assert.equal(records[1].listeners.size, 0)
  assert.deepEqual(manager.resolve(), { gap: 12, slidesPerView: 5 })
})
