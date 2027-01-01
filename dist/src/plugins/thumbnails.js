import { captureNavigationFocus } from '../dom.js'

/**
 * Thumbnails plugin — thumbnail strip for navigation.
 *
 * @param {object} [options]
 * @param {number} [options.width=60] — fallback thumbnail width in px
 * @param {number} [options.height=40] — fallback thumbnail height in px
 * @param {'bottom' | 'left' | 'right'} [options.position='bottom'] — strip position
 * @returns {import('../types').CarouselPlugin}
 */
export function createThumbnails(options = {}) {
  let ctx = null
  let unsubs = []
  let container = null
  /** @type {HTMLElement[]} */
  let thumbEls = []
  let slideKeys = []
  let thumbImages = []
  let thumbSources = []
  let thumbTargets = []

  const width = options.width ?? 60
  const height = options.height ?? 40
  const position = options.position ?? 'bottom'
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new RangeError('Carousel thumbnail dimensions must be positive numbers')
  }
  if (!['bottom', 'left', 'right'].includes(position)) {
    throw new TypeError('Carousel thumbnail position must be bottom, left, or right')
  }

  function updateThumb(index, slide) {
    const thumb = thumbEls[index]
    if (!thumb) return
    const src = slide?.thumb || undefined
    if (thumbSources[index] === src) return
    thumbSources[index] = src
    if (!src) {
      thumbImages[index]?.remove()
      thumbImages[index] = null
      return
    }
    let image = thumbImages[index]
    if (!image) {
      const document = thumb.ownerDocument ?? globalThis.document
      image = document.createElement('img')
      image.alt = ''
      image.draggable = false
      thumbImages[index] = image
      thumb.appendChild(image)
    }
    image.src = src
  }

  function updateSlides(change) {
    if (!ctx || change?.type !== 'update' || !change.fields?.includes('thumb')) return
    const slides = typeof ctx.getSlide === 'function' ? null : ctx.getSlides()
    for (const index of change.updated ?? []) {
      updateThumb(index, slides ? slides[index] : ctx.getSlide(index))
    }
  }

  function buildThumbs() {
    if (!container || !ctx) return
    const owner = ctx
    const document = container.ownerDocument ?? globalThis.document
    const slides = ctx.getSlides()
    // Original wrappers follow collection keys, including distinct occurrences
    // of an anonymous slide and immutable updates to its thumbnail.
    const slideKey = (slide, i) => slide.id ?? owner.getSlideElement?.(i) ?? slide
    if (slides.length === slideKeys.length && slides.every((slide, i) => slideKey(slide, i) === slideKeys[i])) {
      slides.forEach((slide, i) => updateThumb(i, slide))
      updateActive()
      return
    }

    const focus = captureNavigationFocus(container, thumbEls)
    const previousTarget = thumbTargets[focus.index]
    const previousContainer = container
    focus.edit(() => previousContainer.replaceChildren())
    if (ctx !== owner || container !== previousContainer) return
    const redirected = focus.retiredRedirectIndex(thumbEls)
    const restoreIndex = redirected >= 0 ? redirected : focus.index
    const restoreTarget = redirected >= 0 ? thumbTargets[redirected] : previousTarget
    thumbEls = []
    thumbImages = []
    thumbSources = []
    slideKeys = slides.map(slideKey)
    const slideElements = ctx.getSlideElements?.()
    thumbTargets = slides.map((_, index) => slideElements?.[index] ?? ctx.getSlideElement?.(index))
    for (let i = 0; i < slides.length; i++) {
      const thumb = document.createElement('button')
      thumb.className = 'carousel__thumb'
      thumb.type = 'button'
      thumb.style.width = `var(--carousel-thumb-width, ${width}px)`
      thumb.style.height = `var(--carousel-thumb-height, ${height}px)`
      thumb.setAttribute('aria-label', `Go to slide ${i + 1}`)

      thumb.addEventListener('click', () => {
        if (ctx === owner && thumbEls[i] === thumb) owner.goTo(i)
      })
      thumbEls.push(thumb)
      updateThumb(i, slides[i])
      container.appendChild(thumb)
    }

    updateActive()
    if (ctx === owner && focus.index >= 0) {
      // If the focused occurrence was removed, use the surviving selected
      // destination. Legacy contexts without original wrappers keep their
      // existing numeric fallback.
      const retained = restoreTarget ? thumbTargets.indexOf(restoreTarget) : restoreIndex
      focus.restore(thumbEls[retained] ?? thumbEls[ctx.getIndex()])
    }
  }

  function updateActive() {
    if (!ctx) return
    const index = ctx.getIndex()
    for (let i = 0; i < thumbEls.length; i++) {
      thumbEls[i].classList.toggle('carousel__thumb--active', i === index)
      thumbEls[i].setAttribute('aria-current', i === index ? 'page' : 'false')
    }
  }

  return {
    name: 'thumbnails',

    install(context) {
      ctx = context
      const root = context.getRoot()
      if (!root) return
      const document = root.ownerDocument ?? globalThis.document

      container = document.createElement('div')
      container.className = `carousel__thumbnails carousel__thumbnails--${position}`

      if (position === 'left' || position === 'right') {
        root.classList.add(`carousel--thumbs-${position}`)
      }

      root.appendChild(container)
      buildThumbs()

      unsubs.push(
        context.on('slide:change', updateActive),
        context.on('resize', buildThumbs),
        context.on('slides:change', updateSlides),
      )
    },

    destroy() {
      unsubs.forEach(fn => fn())
      unsubs = []
      // Retire this strip's marker before DOM disconnection. A blur or
      // disconnect callback can install a new thumbnails owner synchronously.
      if (position === 'left' || position === 'right') {
        ctx?.getRoot()?.classList.remove(`carousel--thumbs-${position}`)
      }
      container?.remove()
      container = null
      thumbEls = []
      slideKeys = []
      thumbImages = []
      thumbSources = []
      thumbTargets = []
      ctx = null
    },
  }
}
