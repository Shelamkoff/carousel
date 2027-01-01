import test from 'node:test'
import assert from 'node:assert/strict'
import { isSurfaceTransition } from '../src/transitions/SurfaceTransition.js'
import { isViewportTransition } from '../src/transitions/ViewportTransition.js'
import { createSurfaceCrossfade, createSurfacePageTurn } from '../src/transitions/surfaces.js'

test('surface definitions have their own discriminant and a finite commit boundary', () => {
  const definition = { kind: 'surfaces', name: 'custom', createSurfaces: () => ({ render() {} }) }
  for (const commitAt of [undefined, 0, .25, 1]) {
    const candidate = { ...definition, commitAt }
    assert.equal(isSurfaceTransition(candidate), true)
    assert.equal(isViewportTransition(candidate), false)
  }
  for (const commitAt of [-.1, 1.01, NaN, Infinity, '0.5', null]) {
    const candidate = { ...definition, commitAt }
    assert.equal(isSurfaceTransition(candidate), false)
    assert.equal(isViewportTransition(candidate), false)
  }
  for (const candidate of [null, [], {}, { ...definition, kind: 'unknown' },
    { ...definition, name: ' ' }, { ...definition, createSurfaces: null }]) {
    assert.equal(isSurfaceTransition(candidate), false)
  }
  assert.equal(isViewportTransition({ name: 'legacy-cover', create() {} }), true)
  assert.equal(isViewportTransition({ kind: 'cover', name: 'explicit-cover', create() {} }), true)
})

test('surface example factories are fresh reusable definitions with explicit options', () => {
  for (const create of [createSurfaceCrossfade, createSurfacePageTurn]) {
    const first = create()
    const second = create({ name: 'custom-name', commitAt: .75 })
    assert.equal(isSurfaceTransition(first), true)
    assert.equal(first.commitAt, 1)
    assert.equal(second.name, 'custom-name')
    assert.equal(second.commitAt, .75)
    assert.notEqual(first, second)
    assert.throws(() => create({ commitAt: 2 }), RangeError)
    assert.throws(() => create({ commitAt: null }), RangeError)
    assert.throws(() => create({ name: '' }), TypeError)
    assert.throws(() => create({ name: null }), TypeError)
  }
  assert.throws(() => createSurfacePageTurn({ perspective: 0 }), RangeError)
  assert.throws(() => createSurfacePageTurn({ perspective: null }), RangeError)
})

test('surface factories capture each consumed structural option once', () => {
  for (const [factory, pageTurn] of [[createSurfaceCrossfade, false], [createSurfacePageTurn, true]]) {
    const reads = { name: 0, commitAt: 0, perspective: 0 }
    const first = { name: 'captured', commitAt: .25, perspective: 600 }
    const prototype = {}
    const options = Object.create(prototype)
    for (const key of Object.keys(reads)) {
      Object.defineProperty(prototype, key, {
        get() {
          reads[key]++
          if (reads[key] !== 1) throw new Error('ordinary option read twice: ' + key)
          return first[key]
        },
      })
    }
    const definition = factory(options)
    assert.equal(definition.name, 'captured')
    assert.equal(definition.commitAt, .25)
    const container = { style: {} }
    definition.createSurfaces({ container, from: { style: {} }, to: { style: {} }, direction: 1, orientation: 'horizontal' })
    assert.equal(container.style.perspective, pageTurn ? '600px' : undefined)
    assert.deepEqual(reads, { name: 1, commitAt: 1, perspective: pageTurn ? 1 : 0 })
  }
})

test('surface factories preserve undefined defaults and reject the first invalid option', () => {
  for (const [factory, pageTurn] of [[createSurfaceCrossfade, false], [createSurfacePageTurn, true]]) {
    const reads = { name: 0, commitAt: 0, perspective: 0 }
    const options = {}
    for (const key of Object.keys(reads)) {
      Object.defineProperty(options, key, { get() { reads[key]++; return undefined } })
    }
    const definition = factory(options)
    assert.equal(definition.name, pageTurn ? 'surface-page-turn' : 'surface-crossfade')
    assert.equal(definition.commitAt, 1)
    const container = { style: {} }
    definition.createSurfaces({ container, from: { style: {} }, to: { style: {} }, direction: 1, orientation: 'vertical' })
    assert.equal(container.style.perspective, pageTurn ? '1200px' : undefined)
    assert.deepEqual(reads, { name: 1, commitAt: 1, perspective: pageTurn ? 1 : 0 })

    for (const [field, invalid, valid, error] of [
      ['name', null, 'second', TypeError], ['name', '', 'second', TypeError],
      ['commitAt', null, .5, RangeError], ['commitAt', 2, .5, RangeError],
      ...(pageTurn ? [['perspective', null, 600, RangeError], ['perspective', 0, 600, RangeError]] : []),
    ]) {
      let count = 0
      assert.throws(() => factory({ get [field]() { return ++count === 1 ? invalid : valid } }), error)
      assert.equal(count, 1)
    }
    const error = new Error('ordinary accessor error')
    assert.throws(() => factory({ get name() { throw error } }), value => value === error)
  }
})
