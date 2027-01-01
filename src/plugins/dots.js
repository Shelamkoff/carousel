import { captureNavigationFocus } from '../dom.js'
import { getLastSlideIndex } from '../navigation.js'

/**
 * Dots plugin — pagination based on slidesPerScroll.
 *
 * @param {object} [options]
 * @param {boolean} [options.clickable=true]
 * @param {string} [options.pageLabel='Go to page'] Accessible button label before the page number.
 * @returns {import('../types').CarouselPlugin}
 */
export function createDots(options = {}) {
  let ctx = null
  let unsubs = []
  let container = null
  let loopAnchor = 0
  /** @type {HTMLElement[]} */
  let dotEls = []
  let dotTargets = []

  const clickable = options.clickable ?? true
  const { pageLabel = 'Go to page' } = options
  if (typeof pageLabel !== 'string' || !pageLabel.trim()) {
    throw new TypeError('Carousel page label must be a non-empty string')
  }
  if (typeof clickable !== 'boolean') throw new TypeError('Carousel dots clickable must be a boolean')

  function getTargets() {
    if (!ctx) return []
    if (typeof ctx.getPageTargets === 'function') return ctx.getPageTargets(loopAnchor)
    const count = ctx.getSlideCount()
    if (count === 0) return []
    const step = Math.max(1, ctx.getSlidesPerScroll())
    const targets = []

    if (ctx.isLoop()) {
      // Loop navigation is modular. Fixed-step traversal can visit indices
      // that are not multiples of step (e.g. N=5, step=2: 0,2,4,1,3).
      let index = ((loopAnchor % count) + count) % count
      const first = index
      const loopStep = step % count
      do {
        targets.push(index)
        index = (index + loopStep) % count
      } while (index !== first)
      return targets
    }

    const maxIndex = getLastSlideIndex(count, ctx.getSlidesPerView())
    for (let index = 0; index <= maxIndex; index += step) targets.push(index)
    if (targets[targets.length - 1] !== maxIndex) targets.push(maxIndex)
    return targets
  }

  function getActivePage() {
    if (!ctx) return 0
    const targets = getTargets()
    const index = ctx.getIndex()
    const geometry = ctx.getNavigationGeometry?.()
    const position = geometry?.indexToPosition(index, ctx.isLoop())
    const distance = target => geometry ? Math.abs(ctx.isLoop()
      ? geometry.shortestDelta(position, target) : geometry.indexToPosition(target) - position) : Math.abs(target - index)
    let active = 0
    for (let i = 1; i < targets.length; i++) {
      if (distance(targets[i]) < distance(targets[active])) active = i
    }
    return active
  }

  function buildDots() {
    if (!container || !ctx) return
    const owner = ctx
    const document = container.ownerDocument ?? globalThis.document
    const focus = captureNavigationFocus(container, dotEls)
    const previousTarget = dotTargets[focus.index]
    const previousContainer = container
    focus.edit(() => previousContainer.replaceChildren())
    if (ctx !== owner || container !== previousContainer) return
    const redirected = focus.retiredRedirectIndex(dotEls)
    const restoreTarget = redirected >= 0 ? dotTargets[redirected] : previousTarget
    dotEls = []

    const targets = getTargets()
    dotTargets = targets

    for (let i = 0; i < targets.length; i++) {
      const dot = document.createElement(clickable ? 'button' : 'span')
      dot.className = 'carousel__dot'

      if (clickable) {
        dot.type = 'button'
        dot.setAttribute('aria-label', `${pageLabel.trim()} ${i + 1}`)
        dot.addEventListener('click', () => {
          if (ctx === owner && dotEls[i] === dot) owner.goTo(targets[i])
        })
      } else {
        dot.setAttribute('role', 'img')
        dot.setAttribute('aria-label', `Page ${i + 1} of ${targets.length}`)
      }

      dotEls.push(dot)
      container.appendChild(dot)
    }

    updateActive()
    if (ctx === owner && focus.index >= 0) {
      const current = dotTargets.indexOf(restoreTarget)
      focus.restore(dotEls[current >= 0 ? current : getActivePage()])
    }
  }

  function updateActive() {
    // An empty loop has no page to reanchor to.
    if (ctx?.isLoop() && ctx.getSlideCount() > 0 && !getTargets().includes(ctx.getIndex())) {
      loopAnchor = ctx.getIndex()
      buildDots()
      return
    }
    const active = getActivePage()
    for (let i = 0; i < dotEls.length; i++) {
      dotEls[i].classList.toggle('carousel__dot--active', i === active)
      dotEls[i].setAttribute('aria-current', i === active ? 'page' : 'false')
    }
  }

  return {
    name: 'dots',

    install(context) {
      ctx = context
      loopAnchor = context.getIndex()
      const root = context.getRoot()
      if (!root) return
      const document = root.ownerDocument ?? globalThis.document

      container = document.createElement('div')
      container.className = 'carousel__dots'
      container.setAttribute('role', clickable ? 'navigation' : 'group')
      container.setAttribute('aria-label', 'Carousel pagination')
      root.appendChild(container)

      buildDots()

      unsubs.push(
        context.on('slide:change', updateActive),
        context.on('resize', buildDots),
      )
    },

    destroy() {
      unsubs.forEach(fn => fn())
      unsubs = []
      container?.remove()
      container = null
      dotEls = []
      dotTargets = []
      ctx = null
      loopAnchor = 0
    },
  }
}
