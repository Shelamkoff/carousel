import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutoScroll } from '../src/plugins/autoScroll.js'

test('continuous playback rejects invalid speeds and directions before installation', () => {
  for (const speed of [0, -1, NaN, Infinity, '40']) {
    assert.throws(() => createAutoScroll({ speed }), RangeError)
  }
  for (const direction of ['left', 'up', 1, '']) {
    assert.throws(() => createAutoScroll({ direction }), TypeError)
  }
  for (const options of [null, [], '40']) assert.throws(() => createAutoScroll(options), TypeError)
})

test('continuous playback validates each suspension policy', () => {
  for (const key of ['autoStart', 'pauseOnHover', 'pauseOnFocus', 'pauseOnInteraction', 'respectReducedMotion']) {
    assert.throws(() => createAutoScroll({ [key]: 'true' }), TypeError)
    assert.doesNotThrow(() => createAutoScroll({ [key]: false }))
  }
})

test('invalid velocity updates leave the previous configuration intact', () => {
  const scroll = createAutoScroll({ speed: 42, direction: 'backward' })
  const initial = scroll.getState()
  for (const patch of [{ speed: -1 }, { speed: 80, direction: 'right' }, { speed: null }, null, []]) {
    assert.throws(() => scroll.update(patch))
    assert.deepEqual(scroll.getState(), initial)
  }
  scroll.update({ speed: 80 })
  assert.equal(scroll.getState().direction, 'backward')
  assert.equal(scroll.getState().speed, 80)
  assert.equal(initial.speed, 42, 'state snapshots do not mutate')
  assert.ok(Object.isFrozen(initial))
})

test('velocity update snapshots each recognized accessor before merging the current configuration', () => {
  const scroll = createAutoScroll({ speed: 40, direction: 'forward' })
  let directionReads = 0
  scroll.update(Object.create({
    get direction() {
      directionReads++
      scroll.update({ speed: 120 })
      return 'backward'
    },
  }))
  assert.equal(directionReads, 1)
  assert.equal(scroll.getState().speed, 120)
  assert.equal(scroll.getState().direction, 'backward')

  let speedReads = 0
  scroll.update({
    get speed() {
      if (++speedReads > 1) throw Error('speed read twice')
      scroll.update({ direction: 'forward' })
      return 80
    },
  })
  assert.equal(speedReads, 1)
  assert.equal(scroll.getState().speed, 80)
  assert.equal(scroll.getState().direction, 'forward')

  const failure = new Error('partial option read failed')
  assert.throws(() => scroll.update({
    get speed() { scroll.update({ direction: 'backward' }); return 100 },
    get direction() { throw failure },
  }), error => error === failure)
  assert.equal(scroll.getState().speed, 80)
  assert.equal(scroll.getState().direction, 'backward')
  assert.throws(() => scroll.update({ speed: null }), RangeError)
  assert.throws(() => scroll.update({ direction: null }), TypeError)
  assert.equal(scroll.getState().speed, 80)
  assert.equal(scroll.getState().direction, 'backward')
  scroll.update({ speed: undefined, direction: undefined })
  assert.equal(scroll.getState().speed, 80)
  assert.equal(scroll.getState().direction, 'backward')
})
