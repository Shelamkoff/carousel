import { moveElement } from './dom.js'
import { createDecorativeSnapshot } from './createDecorativeSnapshot.js'
import { SlideContent } from './SlideContent.js'
import { resolveLayoutSlots } from './layouts.js'
import { writeSlideProgress } from './renderState.js'
import { createNavigationGeometry } from './NavigationGeometry.js'
import { getExpandCopyCycles } from './expand.js'

/**
 * DOM construction and positioning.
 * In loop mode: slides are absolutely positioned along the selected axis.
 * Track does not use flex — slides controlled entirely by JS.
 */
export class TrackRenderer {
  /** @type {HTMLElement | null} */
  #viewport = null
  /** @type {HTMLElement | null} */
  #track = null
  /** @type {HTMLElement[]} */
  #slideElements = []
  /** @type {HTMLElement[]} */
  #copies = []
  /** @type {Set<HTMLElement>} Custom loop copies that have intersected the viewport. */
  #heightCopies = new Set()
  /** @type {import('./types').SlideData[]} */
  #sourceSlides = []
  /** @type {Array<import('./types').SlideData['content']>} */
  #sourceContent = []
  #sourceKeys = []
  /** @type {HTMLElement | null} */
  #root = null
  /** @type {ResizeObserver | null} */
  #resizeObserver = null
  /** @type {ResizeObserver | null} */
  #slideResizeObserver = null
  /** @type {{ id: number | null, cancel: (id: number) => void } | null} */
  #observedLayoutFrame = null
  /** @type {number} */
  #slidesPerView = 1
  /** @type {number} */
  #gap = 0
  /** @type {number} */
  #slideSize = 0
  /** @type {((previousSlideSize: number) => void) | null} */
  #onResize = null
  /** @type {boolean} */
  #isLoop = false
  #vertical = false
  #expanding = false
  #layoutOptions = { layout: 'standard' }
  #lastSlots = null
  #slotInputs = null
  #failedLayout = false
  #onLayoutError = null
  #onGeometryError = null
  #geometry = null
  #failedGeometry = false
  #measurementDepth = 0
  /** @type {((index: number, error: Error, details: import('./types').SlideErrorDetails) => void) | null} */
  #onRenderError = null
  #document = null
  #view = null
  #revision = 0
  #content = new SlideContent((index, error, details) => this.#reportRenderError(index, error, details))

  /**
   * @param {HTMLElement} container
   * @param {import('./types').SlideData[]} slides
   * @param {{ slidesPerView: number, gap: number, loop?: boolean, ariaLabel?: string, orientation?: 'horizontal' | 'vertical', viewportHeight?: number }} layout
   */
  build(container, slides, layout) {
    this.destroy()
    this.#document = container.ownerDocument ?? document
    this.#view = this.#document.defaultView
    this.#isLoop = layout.loop ?? false

    const root = this.#document.createElement('div')
    root.className = 'carousel' + (this.#isLoop ? ' carousel--loop' : '')
    root.setAttribute('role', 'region')
    root.setAttribute('aria-roledescription', 'carousel')
    root.setAttribute('aria-label', layout.ariaLabel ?? 'Carousel')

    const viewport = this.#document.createElement('div')
    viewport.className = 'carousel__viewport'

    const track = this.#document.createElement('div')
    track.className = 'carousel__track'

    this.#slideElements = slides.map((slide, i) => this.#createSlide(slide, i, slides.length))
    this.#sourceKeys = layout.keys ?? [...slides]
    this.#sourceSlides = [...slides]
    this.#sourceContent = slides.map(slide => slide.content)
    for (const el of this.#slideElements) track.appendChild(el)

    viewport.appendChild(track)
    root.appendChild(viewport)
    container.appendChild(root)

    this.#root = root
    this.#viewport = viewport
    this.#track = track

    this.#configureOrientation(layout)
    this.updateLayout(layout.slidesPerView, layout.gap)
    this.#configureCopies(layout.visibleSlides ?? layout.slidesPerView)
    this.#setupResizeObserver()
    this.#setupSlideResizeObserver()

    return { root, viewport, track }
  }

  /**
   * @param {import('./types').SlideData} slide
   * @param {number} index
   * @param {number} count
   */
  #createSlide(slide, index, count) {
    const el = this.#document.createElement('div')
    el.className = 'carousel__slide'
    el.setAttribute('role', 'group')
    el.setAttribute('aria-roledescription', 'slide')
    el.setAttribute('aria-label', String(index + 1) + ' of ' + count)
    el.dataset.index = String(index)
    if (!slide.lazy) this.#renderContent(el, slide, index)
    return el
  }

  /**
   * Partial swipes need more visual slots than source slides in short loops.
   * Copies are inert and do not participate in logical indexes or events.
   * @param {number} perView
   */
  #configureCopies(perView) {
    const revision = this.#revision
    const retired = this.#copies
    this.#copies = []
    this.#heightCopies.clear()
    this.#slotInputs = null
    // Custom element callbacks may rebuild or destroy while copies detach.
    // Retire the complete old set without touching a nested rebuild's copies.
    for (const node of retired) node.remove()
    if (this.#revision !== revision) return
    if (!this.#isLoop || !this.#track || perView <= 0) return
    const count = this.#slideElements.length
    // Fractional views still need one extra wrap slot while dragging.
    if (count === 0) return
    const cycles = this.#copyCycles(perView, count)
    for (let cycle = 1; cycle <= cycles; cycle++) {
      for (let i = 0; i < count; i++) {
        const snapshot = createDecorativeSnapshot(this.#slideElements[i], () => this.#revision === revision)
        if (!snapshot || this.#revision !== revision) return
        const { element: copy } = snapshot
        copy.dataset.carouselCopy = String(cycle)
        this.#copies.push(copy)
        this.#track.appendChild(copy)
        if (this.#revision !== revision) return
        snapshot.restoreScroll()
      }
    }
  }

  #copyCycles(perView, count) {
    if (!this.#isLoop || count <= 0 || perView <= 0) return 0
    let cycles = count <= Math.ceil(perView) ? Math.ceil(perView / count) : 0
    if (this.#geometry && !this.#geometry.uniform && this.#geometry.loopLength > 0) {
      const largest = this.#geometry.slides.reduce((size, slide) => Math.max(size, slide.size), 0)
      if (this.#geometry.loopLength <= this.viewportSize + largest) {
        cycles = Math.max(cycles, Math.ceil(this.viewportSize / this.#geometry.loopLength))
      }
    }
    if (this.#layoutOptions.layout === 'expand') {
      cycles = getExpandCopyCycles(this.viewportSize, perView, this.#layoutOptions.expandRatio,
        this.#layoutOptions.expandPeek, this.#gap, count, cycles)
    }
    return cycles
  }

  /** A measured expanding layout can require more visual occurrences after resize. */
  expandCopyCapacityChanged() {
    if (!this.#isLoop || this.#layoutOptions.layout !== 'expand') return false
    const count = this.#slideElements.length
    return this.#copies.length !== this.#copyCycles(this.#layoutOptions.visibleSlides ?? this.#slidesPerView, count) * count
  }

  /** @param {number} index */
  #syncCopies(index) {
    const revision = this.#revision
    const original = this.#slideElements[index]
    for (const copy of this.#copies) {
      if (Number(copy.dataset.index) !== index) continue
      const snapshot = createDecorativeSnapshot(original, () => this.#revision === revision)
      if (!snapshot || this.#revision !== revision) return
      copy.replaceChildren(...snapshot.element.childNodes)
      if (this.#revision !== revision) return
      // Local references may target the slide wrapper itself. Keep their new
      // namespace on the retained wrapper as well as its replacement children.
      if (snapshot.element.id) copy.id = snapshot.element.id
      else copy.removeAttribute('id')
      snapshot.restoreScroll(copy)
      for (const name of ['rendered', 'loaded']) {
        if (original.dataset[name] === undefined) delete copy.dataset[name]
        else copy.dataset[name] = original.dataset[name]
      }
      for (const name of ['carousel__slide--error', 'carousel__slide--loaded']) {
        copy.classList.toggle(name, original.classList.contains(name))
      }
    }
  }

  /** @type {number} */
  #lastViewportSize = 0
  #lastViewportCrossSize = 0

  #setupResizeObserver() {
    if (!this.#viewport) return
    const { size, crossSize } = this.#measureViewportDimensions()
    this.#lastViewportSize = size
    this.#lastViewportCrossSize = crossSize
    const Observer = this.#view?.ResizeObserver ?? ResizeObserver
    const observer = new Observer(() => {
      // Delivery only invalidates layout. Measuring offsetWidth/offsetHeight
      // here can force synchronous layout during ResizeObserver delivery.
      if (this.#resizeObserver === observer) this.#scheduleObservedLayout()
    })
    this.#resizeObserver = observer
    observer.observe(this.#viewport)
  }

  #setupSlideResizeObserver() {
    const previous = this.#slideResizeObserver
    this.#slideResizeObserver = null
    previous?.disconnect()
    if (!this.#isLoop && !this.#expanding) return
    const Observer = this.#view?.ResizeObserver ?? ResizeObserver
    const observer = new Observer(() => {
      if (this.#slideResizeObserver === observer) this.#scheduleObservedLayout()
    })
    this.#slideResizeObserver = observer
    for (const slide of this.#slideElements) {
      if (this.#vertical) observer.observe(slide)
      else observer.observe(slide, { box: 'border-box' })
    }
    if (this.#usesCustomCopyHeight()) {
      for (const copy of this.#copies) observer.observe(copy, { box: 'border-box' })
    }
  }

  #scheduleObservedLayout() {
    if (!this.#viewport || this.#observedLayoutFrame !== null) return
    // Read and write geometry only in an owned frame outside observer delivery.
    // A canceled callback must not consume or mutate a later mount's frame.
    const requestFrame = this.#view?.requestAnimationFrame?.bind(this.#view) ?? requestAnimationFrame
    const cancelFrame = this.#view?.cancelAnimationFrame?.bind(this.#view) ?? cancelAnimationFrame
    const frame = { id: null, cancel: cancelFrame }
    this.#observedLayoutFrame = frame
    try {
      frame.id = requestFrame(() => {
        if (this.#observedLayoutFrame !== frame) return
        this.#observedLayoutFrame = null
        if (!this.#viewport) return
        const { size, crossSize } = this.#measureViewportDimensions()
        if (size !== this.#lastViewportSize || crossSize !== this.#lastViewportCrossSize) {
          this.#lastViewportSize = size
          this.#lastViewportCrossSize = crossSize
          const previousSlideSize = this.#slideSize
          if (!this.#recalcSlideSize()) return
          this.#onResize?.(previousSlideSize)
        } else {
          this.#updateTrackHeight()
        }
      })
      // Also handle a host that retires the owner while registering a frame.
      if (this.#observedLayoutFrame !== frame) frame.cancel(frame.id)
    } catch (error) {
      if (this.#observedLayoutFrame === frame) this.#observedLayoutFrame = null
      throw error
    }
  }

  #cancelObservedLayout() {
    const frame = this.#observedLayoutFrame
    this.#observedLayoutFrame = null
    if (frame?.id !== null && frame?.id !== undefined) frame.cancel(frame.id)
  }

  /** @param {(previousSlideSize: number) => void} cb */
  onResize(cb) { this.#onResize = cb }

  /** @param {(index: number, error: Error, details: import('./types').SlideErrorDetails) => void} cb */
  onRenderError(cb) { this.#onRenderError = cb }
  onLayoutError(cb) { this.#onLayoutError = cb }
  onGeometryError(cb) { this.#onGeometryError = cb }
  getNavigationGeometry() { return this.#geometry }
  get isMeasuringGeometry() { return this.#measurementDepth > 0 }
  get revision() { return this.#revision }

  #reportRenderError(index, error, details, handler = this.#onRenderError) {
    if (handler) handler(index, error, details)
    else console.error(`Carousel: failed to render slide ${index}`, error)
  }

  /** @param {HTMLElement} el @param {import('./types').SlideData} slide @param {number} index */
  #renderContent(el, slide, index) {
    const revision = this.#revision
    return this.#content.render(el, slide.content, index, () => this.#revision === revision, slide)
  }

  /** @param {number} trackIndex @param {import('./types').SlideData} slide */
  renderSlide(trackIndex, slide) {
    const revision = this.#revision
    const el = this.#slideElements[trackIndex]
    if (!el) return false
    if (el.dataset.rendered === 'true') return true
    this.#renderContent(el, slide, trackIndex)
    if (this.#revision !== revision || el.dataset.rendered !== 'true') return false
    this.#syncCopies(trackIndex)
    if (this.#revision !== revision) return false
    this.refreshLayout()
    return true
  }

  /** Update one retained identity; metadata changes never touch its DOM or layout. */
  updateSlide(index, slide, { refreshContent = false } = {}) {
    const element = this.#slideElements[index]
    if (!element || !this.#track) return false
    const previous = this.#sourceSlides[index]
    const contentChanged = refreshContent || this.#sourceContent[index] !== slide.content
    const materialize = !!previous.lazy !== !!slide.lazy && !slide.lazy && element.dataset.rendered !== 'true'
    // Publish bookkeeping before entering cleanup/factories, so a nested update
    // can replace it without an obsolete assignment after the callback returns.
    this.#sourceSlides[index] = slide
    this.#sourceContent[index] = slide.content
    if (!contentChanged && !materialize) return true

    const revision = ++this.#revision
    const current = () => this.#revision === revision
    this.#lastSlots = null
    if (slide.lazy) this.#content.clear(element, index, current)
    else this.#renderContent(element, slide, index)
    if (!current()) return false
    this.#syncCopies(index)
    if (!current()) return false
    this.refreshLayout()
    return current()
  }

  /** Keep orientation and viewport sizing together during atomic rebuilds. */
  #configureOrientation(layout) {
    // An error listener may replace content during measurement. Its nested
    // reconciliation inherits this failure instead of recursively retrying it.
    const retainGeometryFailure = this.#measurementDepth > 0
      && this.#layoutOptions.geometry === layout.geometry && this.#failedGeometry
    this.#vertical = layout.orientation === 'vertical'
    this.#expanding = (layout.layout ?? 'standard') !== 'standard' || layout.geometry !== undefined
    this.#layoutOptions = { ...layout, layout: layout.layout ?? 'standard' }
    this.#failedLayout = false
    this.#failedGeometry = retainGeometryFailure
    this.#lastSlots = null
    this.#root?.classList.toggle('carousel--vertical', this.#vertical)
    this.#root?.classList.toggle('carousel--expand', layout.layout === 'expand')
    this.#root?.classList.toggle('carousel--custom-layout', typeof layout.layout === 'object')
    this.#root?.classList.toggle('carousel--geometry', layout.geometry !== undefined)
    if (this.#viewport) {
      this.#viewport.style.height = this.#vertical && layout.viewportHeight !== undefined
        ? layout.viewportHeight + 'px' : ''
      this.#viewport.scrollLeft = 0
      this.#viewport.scrollTop = 0
    }
  }

  #measureViewportDimensions() {
    const viewport = this.#viewport
    const style = viewport.getClientRects?.().length ? this.#view?.getComputedStyle?.(viewport) : null
    const pixels = value => typeof value === 'string' && value.endsWith('px') ? Number.parseFloat(value) : NaN
    const measure = dimension => {
      const fallback = () => dimension === 'height' ? viewport.offsetHeight : viewport.offsetWidth
      if (!style) return fallback()
      // Use the untransformed fractional layout border box, consistent with
      // offsetWidth/offsetHeight, instead of rounding away part of a viewport.
      let size = pixels(style[dimension])
      if (style.boxSizing === 'content-box') {
        size += dimension === 'height'
          ? pixels(style.paddingTop) + pixels(style.paddingBottom) + pixels(style.borderTopWidth) + pixels(style.borderBottomWidth)
          : pixels(style.paddingLeft) + pixels(style.paddingRight) + pixels(style.borderLeftWidth) + pixels(style.borderRightWidth)
      } else if (style.boxSizing !== 'border-box') return fallback()
      return Number.isFinite(size) && size > 0 ? size : fallback()
    }
    return {
      size: measure(this.#vertical ? 'height' : 'width'),
      crossSize: this.#vertical ? measure('width') : 0,
    }
  }

  /** @param {number} slidesPerView @param {number} gap */
  updateLayout(slidesPerView, gap) {
    if (!this.#viewport || !this.#track) return
    this.#slidesPerView = slidesPerView
    this.#gap = gap
    this.#root?.style.setProperty('--carousel-gap', gap + 'px')
    // Non-loop: flex gap for spacing. Loop: gap handled by LoopEngine step.
    this.#track.style.gap = this.#isLoop || this.#expanding ? '' : gap + 'px'
    this.#recalcSlideSize()
  }

  #recalcSlideSize() {
    if (!this.#viewport) return false
    const revision = this.#revision
    const { size, crossSize } = this.#measureViewportDimensions()
    this.#lastViewportSize = size
    this.#lastViewportCrossSize = crossSize
    const totalGap = this.#gap * (this.#slidesPerView - 1)
    this.#slideSize = Math.max(0, (size - totalGap) / this.#slidesPerView)

    const context = {
      viewportSize: size, count: this.#sourceSlides.length,
      slidesPerView: this.#layoutOptions.logicalSlidesPerView ?? this.#slidesPerView,
      gap: this.#gap, orientation: this.#vertical ? 'vertical' : 'horizontal',
      slides: this.#sourceSlides.map((_, index) => ({ index })),
    }
    const uniform = { slideSize: this.#slideSize, step: this.#slideSize + this.#gap }
    let measured
    this.#measurementDepth++
    try {
      const definition = this.#failedGeometry ? undefined : this.#layoutOptions.geometry
      const input = definition ? { ...context,
        slides: this.#sourceSlides.map((slide, index) => ({ index, id: slide.id, meta: slide.meta })),
      } : context
      measured = createNavigationGeometry(input, definition, uniform)
    } catch (error) {
      if (this.#revision !== revision) return false
      this.#failedGeometry = true
      measured = createNavigationGeometry(context, undefined, uniform)
      const normalized = error instanceof Error ? error : new Error(String(error))
      const name = this.#layoutOptions.geometry?.name ?? 'geometry'
      if (this.#onGeometryError) this.#onGeometryError(name, normalized)
      else console.error(`Carousel: geometry "${name}" failed`, normalized)
    } finally {
      this.#measurementDepth--
    }
    if (this.#revision !== revision) return false
    this.#geometry = measured
    this.#lastSlots = null

    for (const [index, el] of this.getPositionElements().entries()) {
      const slideSize = measured.slides[index % measured.count]?.size ?? this.#slideSize
      el.style.width = this.#vertical ? '100%' : slideSize + 'px'
      el.style.minWidth = this.#vertical ? '0' : slideSize + 'px'
      el.style.height = this.#vertical ? slideSize + 'px' : ''
      el.style.minHeight = this.#vertical ? slideSize + 'px' : ''
      el.style.flexBasis = slideSize + 'px'
      el.style.flexShrink = '0'
      el.style.flexGrow = '0'

      if (this.#isLoop || this.#expanding) {
        // Loop/expanding layouts position cards individually
        el.style.position = 'absolute'
        el.style.top = '0'
        el.style.left = '0'
      } else {
        // Non-loop: ensure flex flow (clear any leftover absolute from rebuild)
        el.style.position = ''
        el.style.top = ''
        el.style.left = ''
        el.style.transform = ''
        for (const name of ['--carousel-expand-focus', '--carousel-slide-focus', '--carousel-slide-progress']) {
          el.style.removeProperty?.(name)
        }
      }
    }

    this.#updateTrackHeight()
    return this.#revision === revision
  }

  #usesCustomCopyHeight() {
    return this.#isLoop && !this.#vertical && typeof this.#layoutOptions.layout === 'object'
  }

  #measureSlideHeight(element) {
    const fallback = () => element.offsetHeight || element.scrollHeight
    if (!element.getClientRects?.().length) return fallback()
    const style = this.#view?.getComputedStyle?.(element)
    if (!style) return fallback()

    // CSSOM resolves the used height without including visual transforms.
    // offsetHeight rounds to whole CSS pixels, which can clip a fractional
    // bottom edge and miss height-only ResizeObserver changes.
    const pixels = value => typeof value === 'string' && value.endsWith('px') ? Number.parseFloat(value) : NaN
    let height = pixels(style.height)
    if (style.boxSizing === 'content-box') {
      height += pixels(style.paddingTop) + pixels(style.paddingBottom)
        + pixels(style.borderTopWidth) + pixels(style.borderBottomWidth)
    } else if (style.boxSizing !== 'border-box') return fallback()
    return Number.isFinite(height) && height > 0 ? height : fallback()
  }

  #updateTrackHeight() {
    if (!this.#track) return
    if (this.#vertical) {
      this.#track.style.height = this.#lastViewportSize + 'px'
      return
    }
    if (!this.#isLoop && !this.#expanding) return
    // Set track height from tallest slide (absolute positioning removes from flow)
    // Use scrollHeight as fallback since offsetHeight may be 0 before content renders
    let maxH = 0
    for (const el of this.#slideElements) {
      maxH = Math.max(maxH, this.#measureSlideHeight(el))
    }
    // A numeric layout may give a decorative copy a narrower width than
    // its original. Include copies that have actually entered the viewport;
    // retain their contribution across navigation until this layout is rebuilt.
    for (const copy of this.#heightCopies) {
      if (copy.style.width !== '0px') maxH = Math.max(maxH, this.#measureSlideHeight(copy))
    }
    const height = maxH + 'px'
    if (this.#track.style.height !== height) this.#track.style.height = height
  }

  /** Recalculate dimensions after a plugin renders or changes slide content. */
  refreshLayout() {
    if (this.#isLoop || this.#vertical || this.#expanding) this.#updateTrackHeight()
  }

  /** Rebuild visual coverage after a measured resize, retaining live content. */
  refreshCopies() {
    if (!this.#track) return false
    const revision = ++this.#revision
    this.#lastSlots = null
    this.#configureCopies(this.#layoutOptions.visibleSlides ?? this.#slidesPerView)
    if (this.#revision !== revision) return false
    if (this.#usesCustomCopyHeight()) {
      this.#setupSlideResizeObserver()
      this.#scheduleObservedLayout()
    }
    return this.#revision === revision
  }

  /** @returns {number} */
  get viewportSize() { return this.#lastViewportSize }
  /** Legacy main-axis alias; horizontal behavior is unchanged. */
  get viewportWidth() { return this.#lastViewportSize }
  /** @returns {number} */
  get slideSize() { return this.#slideSize }
  /** Legacy main-axis alias; horizontal behavior is unchanged. */
  get slideWidth() { return this.#slideSize }
  /** @returns {number} */
  get gap() { return this.#gap }
  /** @returns {number} */
  get slidesPerView() { return this.#slidesPerView }

  /** @param {number} offset */
  setPosition(offset) {
    if (!this.#track) return
    this.#track.style.transition = 'none'
    this.#track.style.transform = this.#vertical
      ? `translate3d(0, ${offset}px, 0)` : `translate3d(${offset}px, 0, 0)`
  }

  #getSlotInputs() {
    const count = this.#slideElements.length
    const size = count + (this.#isLoop ? this.#copies.length : 0)
    if (this.#slotInputs?.elements.length === size) return this.#slotInputs

    // Originals are followed by complete copy cycles in logical slide order.
    // This metadata stays stable across renders and does not depend on DOM attributes.
    const elements = this.getPositionElements()
    const descriptors = elements.map((_, slot) => ({ index: slot % count, copy: Math.floor(slot / count) }))
    this.#slotInputs = { elements, descriptors }
    return this.#slotInputs
  }

  /** Numeric geometry is calculated once and shared with effects, never read back from CSS. */
  #baseSlots(position, engine) {
    const geometry = this.#geometry
    if (!geometry) return []
    const { elements, descriptors } = this.#getSlotInputs()
    const slots = geometry.getSlots(descriptors, position, !!engine, this.#lastViewportSize)
    for (let index = 0; index < slots.length; index += 1) slots[index].element = elements[index]
    return slots
  }

  getRenderSlots(position, engine) { return this.#lastSlots ?? this.#baseSlots(position, engine) }

  renderPosition(position, engine) {
    if (!this.#viewport || !this.#track) return false
    const revision = this.#revision
    const options = this.#layoutOptions
    const layout = options.layout
    // Preserve the O(1) track-transform path for an ordinary finite carousel.
    // Its per-slide snapshot is allocated only when a render consumer asks for it.
    if (!engine && layout === 'standard' && !options.geometry) {
      this.#lastSlots = null
      this.setPosition(-position)
      return true
    }
    const base = this.#baseSlots(position, engine)
    let slots = base
    if (layout !== 'standard' && !this.#failedLayout) {
      try {
        const geometry = resolveLayoutSlots(layout, {
          position, step: this.#slideSize + this.#gap, viewportSize: this.#lastViewportSize,
          logicalPosition: this.#geometry?.logicalPosition(position, !!engine) ?? 0,
          gap: this.#gap, count: this.#slideElements.length, loop: !!engine,
          orientation: this.#vertical ? 'vertical' : 'horizontal',
          slides: base.map(({ element, ...slot }) => slot),
        }, options)
        slots = base.map((slot, index) => ({ ...slot, ...geometry[index] }))
      } catch (error) {
        if (this.#revision !== revision) return false
        this.#failedLayout = true
        const name = typeof layout === 'string' ? layout : layout.name
        const normalized = error instanceof Error ? error : new Error(String(error))
        if (this.#onLayoutError) this.#onLayoutError(name, normalized)
        else console.error(`Carousel: layout "${name}" failed`, normalized)
      }
    }
    if (this.#revision !== revision) return false
    this.#track.style.transform = 'none'
    const trackCopyHeight = this.#usesCustomCopyHeight() && !this.#failedLayout
    let heightChanged = false
    if (!trackCopyHeight && this.#heightCopies.size) {
      this.#heightCopies.clear()
      heightChanged = true
    }
    for (const slot of slots) {
      const el = slot.element
      if (layout !== 'standard') {
        el.style[this.#vertical ? 'height' : 'width'] = slot.size + 'px'
        el.style[this.#vertical ? 'minHeight' : 'minWidth'] = slot.size + 'px'
        el.style.flexBasis = slot.size + 'px'
        writeSlideProgress(el, slot.progress)
      }
      el.style.transform = this.#vertical
        ? `translate3d(0, ${slot.offset}px, 0)` : `translate3d(${slot.offset}px, 0, 0)`
      if (trackCopyHeight && slot.isCopy && slot.size > 0 && this.#lastViewportSize > 0
        && slot.offset < this.#lastViewportSize && slot.offset + slot.size > 0
        && !this.#heightCopies.has(el)) {
        this.#heightCopies.add(el)
        heightChanged = true
      }
    }
    this.#lastSlots = slots
    if (heightChanged) this.#scheduleObservedLayout()
    return true
  }

  // Track animations are owned by Carousel's position controller.
  stopAnimation() {
    if (this.#track) this.#track.style.transition = 'none'
  }

  /** @param {import('./types').SlideData[]} slides @param {{ slidesPerView: number, gap: number, loop?: boolean, ariaLabel?: string, orientation?: 'horizontal' | 'vertical', viewportHeight?: number }} layout */
  rebuild(slides, layout, refreshContent = false) {
    if (!this.#track) return
    const revision = ++this.#revision
    this.#cancelObservedLayout()
    const previousObserver = this.#slideResizeObserver
    this.#slideResizeObserver = null
    previousObserver?.disconnect()
    this.#configureCopies(0) // discard old visual copies
    if (this.#revision !== revision) return
    this.#isLoop = layout.loop ?? false
    this.#root?.classList.toggle('carousel--loop', this.#isLoop)
    this.#root?.setAttribute('aria-label', layout.ariaLabel ?? 'Carousel')
    this.#configureOrientation(layout)

    // Reuse the original DOM nodes for unchanged SlideData objects.
    // A breakpoint change must not wipe focus, input state or listeners.
    const pool = new Map()
    for (let i = 0; i < this.#sourceSlides.length; i++) {
      const key = this.#sourceKeys[i]
      if (!pool.has(key)) pool.set(key, { entries: [], cursor: 0 })
      pool.get(key).entries.push({ element: this.#slideElements[i], content: this.#sourceContent[i] })
    }

    const next = []
    for (let index = 0; index < slides.length; index++) {
      const slide = slides[index]
      const key = layout.keys?.[index] ?? slide
      const matches = pool.get(key)
      const previous = matches?.entries[matches.cursor++]
      const el = previous ? previous.element : this.#createSlide(slide, index, slides.length)
      if (this.#revision !== revision) return
      if (previous && (refreshContent === true || refreshContent instanceof Set && refreshContent.has(key)
        || previous.content !== slide.content || !slide.lazy && el.dataset.rendered !== 'true')) {
        if (slide.lazy) this.#content.clear(el, index, () => this.#revision === revision)
        else this.#renderContent(el, slide, index)
        if (this.#revision !== revision) return
      }
      el.dataset.index = String(index)
      el.setAttribute('aria-label', String(index + 1) + ' of ' + slides.length)
      next.push(el)
    }

    // A stable ordering requires no DOM moves at all.
    const kept = new Set(next)
    if (!this.#content.releaseUnused(kept, () => this.#revision === revision)) return
    // A DOM move invalidates indexed live-collection caches. Walk sibling
    // links so large reorderings do not repeatedly rescan children from zero.
    let anchor = this.#track.firstElementChild
    for (const element of next) {
      if (element === anchor) anchor = anchor.nextElementSibling
      else {
        moveElement(this.#track, element, anchor)
        if (this.#revision !== revision) return
      }
    }
    // A connected callback can interrupt an outer insertion before it publishes
    // its element snapshot. Reconcile the owned track, including those wrappers.
    for (const old of [...this.#track.children]) {
      if (!kept.has(old)) {
        old.remove()
        if (this.#revision !== revision) return
      }
    }

    this.#slideElements = next
    this.#slotInputs = null
    this.#sourceKeys = layout.keys ?? [...slides]
    this.#sourceSlides = [...slides]
    this.#sourceContent = slides.map(slide => slide.content)
    if (this.#isLoop) this.#track.style.transform = 'none'
    else this.#track.style.height = ''
    this.updateLayout(layout.slidesPerView, layout.gap)
    if (this.#revision !== revision) return
    this.#configureCopies(layout.visibleSlides ?? layout.slidesPerView)
    if (this.#revision !== revision) return
    this.#setupSlideResizeObserver()
  }

  /** @returns {HTMLElement | null} */
  getRoot() { return this.#root }
  /** @returns {HTMLElement | null} */
  getViewport() { return this.#viewport }
  /** @returns {HTMLElement | null} */
  getTrack() { return this.#track }
  /** @returns {HTMLElement[]} */
  getSlideElements() { return this.#slideElements }
  getPositionElements() { return this.#isLoop ? [...this.#slideElements, ...this.#copies] : this.#slideElements }
  /** @param {number} index @returns {HTMLElement | null} */
  getSlideElement(index) { return this.#slideElements[index] ?? null }

  destroy() {
    this.#revision++
    const root = this.#root
    const copies = this.#copies
    const report = this.#onRenderError
    this.#cancelObservedLayout()
    this.stopAnimation()
    const resizeObserver = this.#resizeObserver
    const slideResizeObserver = this.#slideResizeObserver
    this.#resizeObserver = null
    this.#slideResizeObserver = null
    resizeObserver?.disconnect()
    slideResizeObserver?.disconnect()
    this.#onResize = null
    this.#onRenderError = null
    this.#onLayoutError = null
    this.#onGeometryError = null
    this.#geometry = null
    this.#layoutOptions = { layout: 'standard' }
    this.#lastSlots = null
    this.#slotInputs = null
    this.#copies = []
    this.#heightCopies.clear()
    this.#root = null
    this.#viewport = null
    this.#track = null
    this.#slideElements = []
    this.#sourceSlides = []
    this.#sourceContent = []
    this.#sourceKeys = []
    this.#document = null
    this.#view = null
    this.#content.destroy((index, error, details) => this.#reportRenderError(index, error, details, report))
    for (const copy of copies) copy.remove()
    root?.remove()
  }
}
