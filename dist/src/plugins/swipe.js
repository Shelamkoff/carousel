import { isValueControl, primaryButtonPressed } from '../dom.js'
import { getLastSlideIndex } from '../navigation.js'
import { navigationTarget } from './navigation.js'

// Swipe owns this one core longhand while installed. Preserve the full
// author declaration (including priority) and distinguish later host writes.
const readTouchAction = style => ({
  value: style.getPropertyValue?.('touch-action') ?? style.touchAction ?? '',
  priority: style.getPropertyPriority?.('touch-action') ?? '',
})
const sameTouchAction = (left, right) => left?.value === right?.value && left?.priority === right?.priority
function writeTouchAction(style, { value, priority }) {
  if (typeof style.getPropertyValue === 'function') style.setProperty('touch-action', value, priority)
  else style.touchAction = value
}

/**
 * Swipe plugin — position-first drag.
 *
 * pointerdown on viewport, pointermove/up on window (captures fast drags).
 * Uses setPositionDrag (lightweight, no timer cancellation) during drag.
 *
 * @param {object} [options]
 * @param {number} [options.threshold=50]
 * @param {boolean} [options.mouse=false]
 * @param {number} [options.resistance=0.3]
 * @returns {import('../types').CarouselPlugin}
 */
export function createSwipe(options = {}) {
  let ctx = null
  /** @type {HTMLElement | null} */
  let viewport = null

  const threshold = options.threshold ?? 50
  const enableMouse = options.mouse ?? false
  const resistance = options.resistance ?? 0.3
  if (typeof enableMouse !== 'boolean') {
    throw new TypeError('Carousel swipe mouse must be a boolean')
  }
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError('Carousel swipe threshold must be a non-negative number')
  }
  if (!Number.isFinite(resistance) || resistance < 0 || resistance > 1) {
    throw new RangeError('Carousel swipe resistance must be between 0 and 1')
  }
  const DEAD_ZONE = 5

  let startX = 0
  let startY = 0
  let startPosition = 0
  let startIndex = 0
  let previousTouchAction = null
  let appliedTouchAction = null
  let dragging = false
  let trackMoved = false
  let interruptedSnap = false
  let suppressClick = false
  let directionDecided = false
  let cachedLoop = false
  let cachedStep = 0
  let cachedN = 0
  let cachedPerView = 1
  let cachedPointerId = -1
  let trackPrimaryButton = false
  let cachedVertical = false
  let layoutPerClientPixel = 1
  let cachedGeometry = null

  /** @type {((e: PointerEvent) => void) | null} */
  let onDown = null
  /** @type {((e: PointerEvent) => void) | null} */
  let onMove = null
  /** @type {((e: PointerEvent) => void) | null} */
  let onUp = null
  /** @type {((e: PointerEvent) => void) | null} */
  let onCancel = null
  /** @type {((e: DragEvent) => void) | null} */
  let onDragStart = null
  /** @type {((e: MouseEvent) => void) | null} */
  let onClick = null
  let resizeUnsub = null
  /** @type {AbortController | null} */
  let abortController = null

  function cancelDrag() {
    cachedGeometry = null
    if (!dragging) return
    suppressClick ||= trackMoved
    dragging = false
    trackMoved = false
    directionDecided = false
    if (viewport && cachedPointerId >= 0) {
      try { viewport.releasePointerCapture(cachedPointerId) } catch (_) {}
    }
    cachedPointerId = -1
  }

  return {
    name: 'swipe',

    install(context) {
      ctx = context
      viewport = context.getViewport()
      if (!viewport) return
      const eventWindow = viewport.ownerDocument?.defaultView ?? window

      onDown = /** @param {PointerEvent} e */ (e) => {
        suppressClick = false
        if (!enableMouse && e.pointerType === 'mouse') return
        if (e.defaultPrevented || e.button !== 0) return
        if (dragging || (e.pointerType === 'touch' && !e.isPrimary)) return
        // Controls and editors own their pointer gestures, including nodes
        // exposed through an open shadow root's composed event path.
        const path = e.composedPath?.() ?? []
        for (const node of path.length ? path : [e.target]) {
          const element = /** @type {HTMLElement} */ (node)
          if (isValueControl(element)) return
          if (element?.closest?.('.carousel__arrow, .carousel__dot, .carousel__thumb, .carousel__controls')) return
          if (node === viewport) break
          if (element?.classList?.contains?.('carousel')) return
        }
        if (context.getSlideCount() === 0) return

        // Settle a deferred resize before capturing gesture coordinates.
        // An unclaimed pointer press should not turn a continuous or
        // already-idle position into a logical snap. A retired navigation
        // animation still needs its usual settling behavior on release.
        const phase = context.getRenderState?.()?.phase
        interruptedSnap = phase === undefined || phase === 'animation' || phase === 'drag'
        context.stopAnimation()
        if (!viewport || context.getViewport() !== viewport || context.getSlideCount() === 0) return
        startPosition = context.getPosition()
        startIndex = context.getIndex()

        dragging = true
        trackMoved = false
        directionDecided = false
        startX = e.clientX
        startY = e.clientY
        cachedPointerId = e.pointerId
        trackPrimaryButton = primaryButtonPressed(e)
        cachedLoop = context.isLoop()
        cachedStep = context.getStep()
        cachedN = context.getSlideCount()
        cachedPerView = context.getSlidesPerView()
        cachedGeometry = context.getNavigationGeometry?.() ?? null
        cachedVertical = context.options?.orientation === 'vertical'
        // Pointer coordinates are visual CSS pixels, but the geometry uses
        // the untransformed fractional layout border box. Cache the conversion
        // for an axis-aligned scaled viewport rather than reading layout on
        // each move. Gesture threshold/direction still use client pixels.
        const visual = viewport.getBoundingClientRect?.()
        const visualSize = cachedVertical ? visual?.height : visual?.width
        const layoutSize = cachedGeometry?.viewportSize
        const ratio = layoutSize > 0 && visualSize > 0 ? layoutSize / visualSize : 1
        layoutPerClientPixel = Number.isFinite(ratio) && ratio > 0 ? ratio : 1

      }

      onMove = /** @param {PointerEvent} e */ (e) => {
        if (!dragging || e.pointerId !== cachedPointerId) return

        if (trackPrimaryButton && !(e.buttons & 1)) return interrupt()

        const dx = e.clientX - startX
        const dy = e.clientY - startY
        const delta = cachedVertical ? dy : dx
        const crossDelta = cachedVertical ? dx : dy

        // Dead zone: don't decide direction until 5px of movement
        if (!directionDecided) {
          if (Math.abs(dx) < DEAD_ZONE && Math.abs(dy) < DEAD_ZONE) return
          directionDecided = true
          if (Math.abs(crossDelta) > Math.abs(delta)) {
            interrupt()
            return
          }
          // Capturing on pointerdown retargets an ordinary link/button click
          // to the viewport. Take capture only after a carousel-axis drag starts.
          try { viewport?.setPointerCapture(e.pointerId) } catch { /* detached pointer */ }
        }

        trackMoved = true
        e.preventDefault()

        let newPos = startPosition - delta * layoutPerClientPixel

        if (!cachedLoop) {
          const maxPos = cachedGeometry?.maxPosition ?? Math.max(0, cachedN - cachedPerView) * cachedStep
          if (newPos < 0) newPos = newPos * resistance
          else if (newPos > maxPos) newPos = maxPos + (newPos - maxPos) * resistance
        }

        // Lightweight: only updates position + renders, no timer cleanup
        context.setPositionDrag(newPos)
      }

      onUp = /** @param {PointerEvent} e */ (e) => {
        if (!dragging || e.pointerId !== cachedPointerId) return
        dragging = false
        const geometry = cachedGeometry
        cachedGeometry = null

        if (viewport && cachedPointerId >= 0) {
          try { viewport.releasePointerCapture(cachedPointerId) } catch (_) {}
        }

        cachedPointerId = -1
        if (!trackMoved) {
          if (interruptedSnap) context.snapBack(startIndex)
          return
        }
        suppressClick = true

        const delta = cachedVertical ? e.clientY - startY : e.clientX - startX

        if (Math.abs(delta) < threshold || (geometry ? geometry.loopLength <= 0 : cachedStep <= 0)) {
          context.snapBack(startIndex)
          return
        }

        const pos = context.getPosition()
        const engine = context.getLoopEngine()
        const perScroll = context.getSlidesPerScroll()
        const pageScroll = perScroll > 1
          || context.options?.slidesPerScroll === 'auto' && geometry && !geometry.uniform
        const direction = delta < 0 ? 1 : -1
        let targetIdx

        if (pageScroll) {
          // Exactly one scroll step from the index at pointerdown.
          targetIdx = navigationTarget(context, direction, startIndex)
        } else {
          targetIdx = geometry ? geometry.positionToIndex(pos, cachedLoop)
            : engine ? engine.toIndex(pos) : Math.round(pos / cachedStep)
          if (targetIdx === startIndex) targetIdx = navigationTarget(context, direction, startIndex)
        }

        if (cachedLoop) {
          targetIdx = ((targetIdx % cachedN) + cachedN) % cachedN
        } else {
          const maxIdx = geometry?.lastIndex ?? getLastSlideIndex(cachedN, cachedPerView)
          targetIdx = Math.max(0, Math.min(targetIdx, maxIdx))
        }

        if (targetIdx === startIndex) {
          context.snapBack(startIndex)
          return
        }

        context.goToAfterDrag(targetIdx, startIndex, pageScroll ? direction : undefined, startPosition)
      }

      const interrupt = () => {
        if (!dragging) return
        // Unclaimed gestures must retain the current physical coordinate.
        // Settle only a moved track or an interrupted snap animation.
        const needsSnap = trackMoved || interruptedSnap
        cancelDrag()
        if (needsSnap) context.snapBack(startIndex)
      }
      onCancel = e => {
        if (e.pointerId === cachedPointerId) interrupt()
      }

      // AbortController: all listeners cleaned up on signal abort (destroy or DOM removal)
      const Controller = eventWindow.AbortController ?? AbortController
      abortController = new Controller()
      const signal = abortController.signal

      // pointerdown on viewport, move/up on WINDOW (captures fast drags outside viewport)
      viewport.addEventListener('pointerdown', onDown, { signal })
      viewport.addEventListener('lostpointercapture', event => {
        // Descendants can lose implicit capture when the viewport takes over.
        if (event.target === viewport && event.pointerId === cachedPointerId) interrupt()
      }, { signal })
      eventWindow.addEventListener('pointermove', onMove, { signal })
      eventWindow.addEventListener('pointerup', onUp, { signal, capture: true })
      eventWindow.addEventListener('pointercancel', onCancel, { signal, capture: true })
      // A window or tab switch can prevent pointerup from reaching this page.
      eventWindow.addEventListener('blur', interrupt, { signal })
      const ownerDocument = viewport.ownerDocument
      ownerDocument?.addEventListener?.('visibilitychange', () => {
        if (ownerDocument.hidden) interrupt()
      }, { signal })

      const updateTouchAction = () => {
        if (!viewport) return
        const style = viewport.style
        const current = readTouchAction(style)
        if (!appliedTouchAction || !sameTouchAction(current, appliedTouchAction)) {
          previousTouchAction = current
        }
        const value = context.options?.orientation === 'vertical' ? 'pan-x pinch-zoom' : 'pan-y pinch-zoom'
        writeTouchAction(style, { value, priority: current.priority })
        appliedTouchAction = readTouchAction(style)
      }
      updateTouchAction()
      onDragStart = e => e.preventDefault()
      viewport.addEventListener('dragstart', onDragStart, { signal })
      onClick = e => {
        if (!suppressClick || e.detail === 0) return
        suppressClick = false
        e.preventDefault()
        e.stopPropagation()
      }
      viewport.addEventListener('click', onClick, { capture: true, signal })

      resizeUnsub = context.on('resize', () => {
        // A new geometry/axis invalidates all captured gesture coordinates.
        cancelDrag()
        updateTouchAction()
      })
    },

    destroy() {
      const owner = ctx
      const frame = dragging && trackMoved ? owner?.getRenderState?.() : null
      const origin = startIndex
      cancelDrag()
      resizeUnsub?.()
      resizeUnsub = null
      // Abort all listeners at once (viewport + window)
      abortController?.abort()
      abortController = null
      if (viewport && previousTouchAction && sameTouchAction(readTouchAction(viewport.style), appliedTouchAction)) {
        writeTouchAction(viewport.style, previousTouchAction)
      }
      previousTouchAction = appliedTouchAction = null
      viewport = null
      onDown = null
      onMove = null
      onUp = null
      onCancel = null
      onDragStart = null
      onClick = null
      suppressClick = false
      ctx = null
      // Releasing capture can start a different motion. Only settle our
      // outstanding drag, and do so after the old listeners are gone.
      if (frame?.phase === 'drag' && owner.getRenderState() === frame) owner.snapBack(origin)
    },
  }
}
