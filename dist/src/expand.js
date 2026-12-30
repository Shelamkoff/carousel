/**
 * Pure main-axis geometry for an expanding, position-first carousel.
 * Exactly one logical slide is active; the visible preview count controls
 * how the active card shares space with narrower neighboring cards.
 */
export function getExpandGeometry(position, viewportSize, visible, ratio, peek, gap, count, loop) {
  const edge = Math.min(peek, viewportSize / 4)
  const rest = visible - 1
  const compact = Math.max(0, (viewportSize - edge - rest * gap) / (ratio + rest))
  const growth = compact * (ratio - 1)
  const anchorIndex = Math.floor(position)
  const phase = position - anchorIndex
  const currentSize = compact + growth * (1 - phase)
  let anchor = edge - phase * (currentSize + gap)

  // A finite final slide has no following card. Shift the group so the
  // previous card remains in view instead of leaving an empty trailing edge.
  if (!loop && count > 0) {
    const endProgress = Math.max(0, Math.min(1, position - (count - 2)))
    const endAnchor = Math.max(edge, viewportSize - edge - (compact + growth))
    anchor += (endAnchor - edge) * endProgress
  }
  return { position, compact, growth, gap, anchor, anchorIndex, phase }
}

/** O(1) slot calculation: only the two slides around the focus can grow. */
export function getExpandSlot(geometry, virtualIndex) {
  const { position, compact, growth, gap, anchor, anchorIndex, phase } = geometry
  const distance = virtualIndex - anchorIndex
  const focus = Math.max(0, 1 - Math.abs(virtualIndex - position))
  const offset = anchor + distance * (compact + gap)
    + (distance > 0 ? growth * (1 - phase) + (distance > 1 ? growth * phase : 0) : 0)
  return { offset, size: compact + growth * focus, focus }
}

/** First slot whose trailing edge has not cleared the leading viewport edge. */
export function getExpandLoopStart({ anchor, anchorIndex, compact, gap }) {
  const step = compact + gap
  if (step <= 0) return anchorIndex
  const firstCompactSlot = Math.floor((-anchor - compact) / step) + 1
  return anchorIndex + Math.min(0, firstCompactSlot)
}

const MAX_EXTRA_EXPAND_SLOTS = 256

/**
 * A conservative bound on the virtual slots that can intersect the viewport
 * during any phase of an expanding step. The two enlarged cards share one
 * growth amount. Away from them the compact step is constant; the right
 * edge of the enlarged pair moves quadratically over the phase.
 */
export function getExpandCopyCycles(viewportSize, visible, ratio, peek, gap, count, baseline) {
  if (viewportSize <= 0 || count <= 0) return baseline
  const { compact, growth, anchor: edge } = getExpandGeometry(0, viewportSize, visible, ratio, peek, gap, count, true)
  const step = compact + gap
  if (compact <= 0 || !Number.isFinite(step) || step <= 0) return baseline
  const phase = growth > 0 ? Math.min(1, (step + growth) / (2 * growth)) : 1
  const minimumRightAnchor = edge - phase * step + growth * (1 - phase + phase * phase)
  // When both compact tails are visible, their continuous span excludes the
  // shared growth. When one tail is absent, bound the other independently.
  const maxSlots = Math.max(2,
    Math.ceil((viewportSize - growth + compact) / step),
    Math.ceil((viewportSize - minimumRightAnchor) / step),
    1 - Math.floor((-edge - compact) / step))
  const cycles = Math.max(baseline, Math.ceil(maxSlots / count) - 1)
  // Very dense configurations (e.g. enormous ratios with near-zero compact
  // widths) can imply an impractical number of additional DOM copies. Retain
  // the existing copy budget rather than introduce unbounded extra allocation.
  return Number.isSafeInteger(cycles) && (cycles - baseline) * count <= MAX_EXTRA_EXPAND_SLOTS ? cycles : baseline
}

/** Actual visible occurrence range; the first wrap slot can be just offscreen. */
export function getExpandVisibleRange(geometry, viewportSize, loopStart) {
  const { anchor, anchorIndex, compact, gap, growth } = geometry
  const step = compact + gap
  if (compact <= 0 || step <= 0 || viewportSize <= 0) return undefined
  const epsilon = 8 * Number.EPSILON * Math.max(1, viewportSize, Math.abs(anchor), growth)
  const firstSlot = getExpandSlot(geometry, loopStart)
  const first = firstSlot.offset + firstSlot.size <= epsilon ? loopStart + 1 : loopStart
  const next = getExpandSlot(geometry, anchorIndex + 1)
  const last = Math.max(anchorIndex, next.offset < viewportSize - epsilon ? anchorIndex + 1 : anchorIndex,
    anchorIndex + Math.ceil((viewportSize - epsilon - anchor - growth) / step) - 1)
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return undefined
  return { first, last }
}

/** Wrap offscreen slots and keep the original closest to the active visible card. */
export function getExpandVirtualIndex(index, position, count, first, copy = 0, visibleRange) {
  if (count <= 0) return index
  const firstOccurrence = index + Math.ceil((first - index) / count) * count
  const nearest = index + Math.round((position - index) / count) * count
  let original = Math.max(firstOccurrence, nearest)
  if (visibleRange) {
    const firstVisible = index + Math.ceil((visibleRange.first - index) / count) * count
    const lastVisible = index + Math.floor((visibleRange.last - index) / count) * count
    if (firstVisible <= lastVisible) original = Math.max(firstVisible, Math.min(lastVisible, nearest))
  }
  if (!copy) return original
  const occurrence = firstOccurrence + (copy - 1) * count
  return occurrence < original ? occurrence : occurrence + count
}
