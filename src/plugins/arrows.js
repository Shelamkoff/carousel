import { canNavigate } from './navigation.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const ARROW_PATH = { prev: 'M15 6l-6 6l6 6', next: 'M9 6l6 6l-6 6' }

function setArrowContent(button, direction, markup) {
  if (markup !== undefined) {
    // Custom markup remains an explicit, application-owned HTML sink.
    button.innerHTML = markup
    return
  }
  const document = button.ownerDocument ?? globalThis.document
  const svg = document.createElementNS(SVG_NS, 'svg')
  for (const [name, value] of Object.entries({
    class: 'carousel__arrow-icon', width: '24', height: '24', viewBox: '0 0 24 24',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
  })) svg.setAttribute(name, value)
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', ARROW_PATH[direction])
  svg.appendChild(path)
  button.appendChild(svg)
}

/**
 * Arrows plugin — prev/next navigation buttons.
 *
 * @param {object} [options]
 * @param {string} [options.prevHTML] — custom prev button markup
 * @param {string} [options.nextHTML] — custom next button markup
 * @param {boolean} [options.hideOnEdge=true] — hide at boundaries when not looping
 * @param {boolean} [options.hideOnIdle=false] — slide arrows out until viewport hover or keyboard focus
 * @returns {import('../types').CarouselPlugin}
 */
export function createArrows(options = {}) {
  let ctx = null
  let unsubs = []
  let prevBtn = null
  let nextBtn = null
  let viewport = null

  const hideOnEdge = options.hideOnEdge ?? true
  const hideOnIdle = options.hideOnIdle ?? false
  if (typeof hideOnEdge !== 'boolean') throw new TypeError('Carousel arrows hideOnEdge must be a boolean')
  if (typeof hideOnIdle !== 'boolean') throw new TypeError('Carousel arrows hideOnIdle must be a boolean')
  const prevHTML = options.prevHTML
  if (prevHTML !== undefined && typeof prevHTML !== 'string') throw new TypeError('Carousel arrows prevHTML must be a string')
  const nextHTML = options.nextHTML
  if (nextHTML !== undefined && typeof nextHTML !== 'string') throw new TypeError('Carousel arrows nextHTML must be a string')

  function updateVisibility() {
    if (!ctx || !prevBtn || !nextBtn) return
    const hasSlides = ctx.getSlideCount() > 1
    const showPrevious = hasSlides && (!hideOnEdge || canNavigate(ctx, -1))
    const showNext = hasSlides && (!hideOnEdge || canNavigate(ctx, 1))
    const focused = viewport?.getRootNode?.()?.activeElement ?? viewport?.ownerDocument?.activeElement
    prevBtn.style.display = showPrevious ? '' : 'none'
    nextBtn.style.display = showNext ? '' : 'none'

    if (focused === prevBtn && !showPrevious && showNext) nextBtn.focus({ preventScroll: true })
    else if (focused === nextBtn && !showNext && showPrevious) prevBtn.focus({ preventScroll: true })
  }

  return {
    name: 'arrows',

    install(context) {
      ctx = context
      viewport = context.getViewport()
      if (!viewport) return
      if (hideOnIdle) viewport.classList.add('carousel__viewport--arrows-on-hover')
      const document = viewport.ownerDocument ?? globalThis.document

      prevBtn = document.createElement('button')
      prevBtn.className = 'carousel__arrow carousel__arrow--prev'
      if (prevHTML === undefined) prevBtn.className += ' carousel__arrow--default-icon'
      prevBtn.type = 'button'
      prevBtn.setAttribute('aria-label', 'Previous slide')
      setArrowContent(prevBtn, 'prev', prevHTML)
      prevBtn.addEventListener('click', () => context.prev())

      nextBtn = document.createElement('button')
      nextBtn.className = 'carousel__arrow carousel__arrow--next'
      if (nextHTML === undefined) nextBtn.className += ' carousel__arrow--default-icon'
      nextBtn.type = 'button'
      nextBtn.setAttribute('aria-label', 'Next slide')
      setArrowContent(nextBtn, 'next', nextHTML)
      nextBtn.addEventListener('click', () => context.next())

      viewport.appendChild(prevBtn)
      viewport.appendChild(nextBtn)

      unsubs.push(
        context.on('slide:change', updateVisibility),
        context.on('resize', updateVisibility),
      )

      updateVisibility()
    },

    destroy() {
      unsubs.forEach(fn => fn())
      unsubs = []
      // Retire the shared viewport marker before disconnecting custom
      // arrow content: its callbacks may install a new arrows owner.
      if (hideOnIdle) viewport?.classList.remove('carousel__viewport--arrows-on-hover')
      prevBtn?.remove()
      nextBtn?.remove()
      prevBtn = null
      nextBtn = null
      viewport = null
      ctx = null
    },
  }
}
