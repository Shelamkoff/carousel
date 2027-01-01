# @shelamkoff/carousel

[![npm version](https://img.shields.io/npm/v/%40shelamkoff%2Fcarousel)](https://www.npmjs.com/package/@shelamkoff/carousel)
[![Live demo](https://img.shields.io/badge/demo-live-4357b4)](https://shelamkoff.github.io/carousel/)
[![MIT license](https://img.shields.io/badge/license-MIT-2ea44f)](./LICENSE)

Framework-agnostic, position-based carousel and slider with responsive layouts, loop mode, cancellable transitions, typed events, touch gestures, accessibility, and composable plugins. Published as an ESM package for modern browsers.

[Live demo](https://shelamkoff.github.io/carousel/) · [Slide API playground](https://shelamkoff.github.io/carousel/demo-assets/api.html) · [npm](https://www.npmjs.com/package/@shelamkoff/carousel) · [Русская версия](./README.ru.md)

## Highlights

- Responsive single- and multi-slide layouts with fixed or automatic scroll steps.
- Loop mode, 14 built-in transitions, custom effects, keyboard control, touch and mouse gestures.
- Arrows, dots, thumbnails, autoplay, continuous scrolling, lazy loading, swipe, and parallax plugins.
- Framework-independent lifecycle, typed events, and TypeScript declarations.
- Keyed slide updates, reordering and collection replacement that preserve unchanged content.
- Physical navigation geometry for variable slide sizes, independent visual layouts, and content effects on the shared render timeline.
- Owned slide content with cleanup hooks, plus surface crossfade and page-turn transition factories.

## Installation

```bash
npm install @shelamkoff/carousel @shelamkoff/event-bus
```

Import the required stylesheet once in the application:

```js
import '@shelamkoff/carousel/styles.css'
```

`carouselStylesUrl` is also exported when the host needs to create its own `<link>` element.

In development, Vite resolves the CSS asset with `?url` even when dependencies are prebundled. For bundlers without `?url` support, use the standard ESM entry and import `@shelamkoff/carousel/styles.css` directly.

## Quick start

```html
<div id="gallery"></div>
```

```js
import {
  Carousel,
  createArrows,
  createDots,
  createKeyboard,
  createSwipe,
} from '@shelamkoff/carousel'
import '@shelamkoff/carousel/styles.css'

const carousel = new Carousel('#gallery', [
  {
    content: () => Object.assign(document.createElement('img'), {
      src: '/photos/forest.jpg',
      alt: 'Forest',
    }),
    thumb: '/photos/forest-thumb.jpg',
  },
  { content: '<p>Trusted application markup</p>' },
], {
  loop: true,
  gap: 16,
  plugins: [
    createArrows(),
    createDots(),
    createKeyboard(),
    createSwipe({ mouse: true }),
  ],
})

const unsubscribe = carousel.on('slide:change', ({ index, slide }) => {
  console.log(index, slide.meta)
})

carousel.next()

// Later:
unsubscribe()
carousel.destroy()
```

The container may be an `HTMLElement` or a CSS selector. A selector that does not resolve to an element causes the constructor to throw.

## Slide data

```ts
interface SlideData {
  id?: string | number
  content: string | HTMLElement | (() => HTMLElement | SlideContentInstance)
  thumb?: string
  lazy?: boolean
  meta?: Record<string, unknown>
}

interface SlideContentInstance {
  readonly element: HTMLElement
  destroy?(): void
}
```

- A render function is the safest choice for dynamic or untrusted data.
- An `HTMLElement` is **cloned** into the carousel with `cloneNode(true)`; listeners registered on the original element are not copied. Use a render function to attach interactive behavior to each rendered element.
- A string is assigned as HTML and is therefore trusted developer input.
- `thumb` is consumed by the thumbnails plugin, `lazy` by lazy loading, and `meta` remains application-owned metadata.
- `id` is an optional stable identity for immutable collection updates. It must be a non-empty string or a finite number, unique within the collection; numeric `1` and string `'1'` are distinct. Without `id`, reconciliation uses the slide object's identity. See [changing slides](#changing-slides-without-remounting).

### Content that owns resources

A content factory can return `{ element, destroy }` when a slide owns timers, subscriptions, observers or a framework instance:

```js
function renderClock() {
  const element = document.createElement('output')
  const update = () => { element.textContent = new Date().toLocaleTimeString() }
  update()
  const timer = setInterval(update, 1000)
  return { element, destroy() { clearInterval(timer) } }
}

carousel.addSlide({ id: 'clock', content: renderClock })
```

Cleanup runs exactly once while the owned element is still attached, before replacement, explicit refresh, removal or carousel destruction. Moving a slide and keyed reconciliation with the same content reference retain its resource. Inert loop copies and transition snapshots do not create additional content owners or call the factory again. A factory-created root element may belong to only one active slide owner, including across carousels; create a fresh element for each factory call.

Short-loop replicas and surface transitions use inert decorative snapshots. Snapshot construction does not instantiate custom elements or embedded documents: custom elements become ordinary styled elements with safe light-DOM content, customized built-ins lose their `is` attribute, and iframe/object/embed/script content becomes decorative boxes. Video/audio do not play in a snapshot; ordinary form state, canvas pixels and images are copied, and local IDs/references are namespaced. Generated IDs are opaque: separate module copies use their own namespaces, and existing IDs in the source tree and document are checked at capture time. This also supports separately constructed detached hosts; avoid introducing duplicate IDs afterward. Captured scroll positions are restored immediately on both axes rather than inheriting smooth scrolling. A decoded picture with an unambiguously identifiable ordinary source candidate retains the selected image resource, density and source dimensions; unloaded, malformed or ambiguous candidate sets keep native selection behavior. Shadow DOM and pixels inside an embedded application cannot be reproduced. Snapshots refresh through the existing slide render/refresh/rebuild lifecycle; they do not mirror arbitrary application mutations continuously. The original retains the single live browser/application instance. Use finite navigation or enough loop originals when every visible representation must remain a live interactive application.

Factories and cleanup hooks are synchronous. Promise results are rejected through `slide:error`. If a factory synchronously changes the carousel before returning, its obsolete result is disposed without being attached. A factory that throws before returning its cleanup hook must release resources it already acquired.

## Configuration

| Option | Type | Default | Purpose |
| --- | --- | --- | --- |
| `slidesPerView` | `number` | `1` | Uniform visible count; positive fractions such as `1.15` and `2.25` are supported. Custom `geometry` supplies physical sizes. |
| `slidesPerScroll` | `number \| 'auto'` | `1` | Logical index step. `'auto'` uses the uniform visible count, or a physical viewport page with custom geometry. |
| `orientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | Navigation, layout, keyboard, swipe and parallax axis. |
| `layout` | `CarouselLayout` | `'standard'` | `'standard'`, `'expand'`, or a custom numeric presentation definition. |
| `geometry` | `CarouselGeometryDefinition` | none | Physical slide sizes, snap points, finite bounds and loop length. |
| `expandVisible` | `number` | `2.5` | Number of compact-card equivalents used by the expanding layout (fractions supported). |
| `expandRatio` | `number` | `2.5` | Active-to-compact card size ratio; at least 1. |
| `expandPeek` | `number` | `32` | Leading inset in pixels, limited to a quarter of the viewport. |
| `viewportHeight` | `number` | CSS `400px` | Positive viewport height in CSS pixels, used only in vertical mode. Omit to use `--carousel-vertical-height`. |
| `gap` | `number` | `0` | Gap between slides in CSS pixels. |
| `transition` | `CarouselTransition` | `'slide'` | A built-in name or a custom transition definition. See transitions below. |
| `transitionDuration` | `number` | `400` | Transition duration in milliseconds. |
| `loop` | `boolean` | `false` | Circular navigation using positioned originals. In short loops only, inert visual replicas fill the viewport. |
| `startIndex` | `number` | `0` | Initial logical slide index. Used only during construction. |
| `ariaLabel` | `string` | `'Carousel'` | Accessible name for the carousel region. |
| `breakpoints` | `Record<number, Partial<CarouselResponsiveOptions>>` | none | Options applied when the viewport is at least the numeric width. |
| `plugins` | `CarouselPlugin[]` | `[]` | Plugins installed during construction. |

Breakpoint values override base options. Breakpoint changes, collection mutations and `update(options)` reuse the DOM of unaffected slides. Call `refresh(index)` to rerender one slide or `refresh()` to rerender the collection. Navigation completes immediately when the user prefers reduced motion (`prefers-reduced-motion: reduce`).

Partial `update(options)` captures enumerable option and supplied breakpoint-record values before merging with the current configuration. Nested application updates keep omitted values, and an update whose option accessor destroys the carousel does not revive it.

```js
const carousel = new Carousel('#gallery', slides, {
  slidesPerView: 1,
  slidesPerScroll: 'auto',
  breakpoints: {
    640: { slidesPerView: 2, gap: 12 },
    1024: { slidesPerView: 4, gap: 20 },
  },
})
```

### Fractional and vertical galleries

`slidesPerView` is not rounded. `1.15` and `2.25` show a partial next slide, with the specified `gap`; they work in finite and loop layouts. `slidesPerScroll: 'auto'` advances the whole-number portion (at least one), while an explicit positive integer controls the step independently.

```js
const gallery = new Carousel('#gallery', slides, {
  orientation: 'vertical',
  viewportHeight: 420,
  slidesPerView: 1.15,
  gap: 16,
  loop: true,
  plugins: [createArrows(), createKeyboard(), createSwipe({ mouse: true })],
})
gallery.update({ slidesPerView: 2.25 })
```

Vertical mode uses Up/Down keys, vertical dragging and top/bottom arrows. Cross-axis touch scrolling and pinch zoom remain available. A vertical gallery needs a bounded viewport: use `viewportHeight`, or omit it and set `--carousel-vertical-height: clamp(280px, 60vh, 520px)` on the host. The CSS fallback is `400px`. Horizontal mode keeps its content-driven height. Both options can be changed through `update()` or breakpoints; breakpoint thresholds still refer to window width. Physical navigation uses the fractional untransformed viewport border box in CSS pixels. Observed fractional cross-axis width changes also invalidate vertical layouts. All transition presets work with either orientation; mask designs such as `stairs-horizontal` retain their own visual direction.

[Try fractional slides, vertical navigation and themed controls](https://shelamkoff.github.io/carousel/?orientation=vertical&slidesPerView=1.15#gallery-example).

### Expanding editorial cards

Set `layout: 'expand'` to display one prominent card and narrower adjacent previews. This is a **layout**, not an overlay transition: the same position-driven animation resizes the cards and exposes a continuous `--carousel-expand-focus` value (0…1) on each slide. The supplied CSS animates the caption, font size and supporting text when your card uses `carousel__expand-card`, `carousel__expand-image`, `carousel__expand-caption`, `carousel__expand-title` and `carousel__expand-meta` classes. Your own HTML and CSS can consume the focus variable instead.

```js
const carousel = new Carousel('#stories', storySlides, {
  layout: 'expand',
  slidesPerView: 1,       // exactly one logical active slide
  expandVisible: 2.45,   // active card plus partial neighboring previews
  expandRatio: 2.6,
  expandPeek: 28,
  gap: 16,
  loop: true,
  transitionDuration: 650,
  plugins: [
    createArrows(), createSwipe({ mouse: true }), createKeyboard(),
    createAutoplay({ interval: 5500 }),
    createControls({ progress: 'bar', playPause: true, counter: true }),
  ],
})
```

The layout keeps `slidesPerView: 1` so finite navigation, swipes, dots and the counter still refer to individual cards. Use `expandVisible` to set the visual preview count. `expandRatio` and `expandVisible` must be at least 1; `expandPeek` must be non-negative. `fade` cannot be combined with the expanding layout; positional `slide` and decorative cover presets are supported. Both orientations, responsive breakpoints, updates, short loops and reduced motion are supported. Set height with `--carousel-expand-height` in horizontal mode, and use `viewportHeight` for vertical mode. CSS theme tokens include `--carousel-expand-radius`, `--carousel-expand-inset`, `--carousel-expand-badge-bg`, `--carousel-expand-card-bg`, and `--carousel-expand-scrim`.

Short expanding loops reserve enough inert decorative copies for both partially visible edges throughout a swipe and update that capacity when measured layout changes, without remounting original card content. The closest visible occurrence retains the live card. For extraordinarily dense geometry that would require more than 256 additional copies beyond the ordinary short-loop budget, the existing budget is retained; seamless coverage is not guaranteed in that extreme case.

[Try expanding cards in the live demo](https://shelamkoff.github.io/carousel/#expand-example).

### Playback controls, elapsed time and counter

`createControls()` adds optional UI. It can be installed before or after `createAutoplay()`; playback and time progress are visible only when autoplay is installed. The counter also works without autoplay.

```js
const controls = createControls({
  playPause: true,
  progress: 'circle', // 'circle', 'bar', or false
  counter: true,
  position: 'below', // 'below' or 'overlay'
  labels: { play: 'Play slideshow', pause: 'Pause slideshow' },
})
const gallery = new Carousel('#gallery', slides, {
  slidesPerView: 2.25,
  gap: 16,
  loop: true,
  plugins: [
    createArrows(), createSwipe({ mouse: true }),
    createAutoplay({ interval: 4500, pauseOnInteraction: false }),
    controls,
  ],
})
controls.update({ progress: 'bar', counter: false })
```

Each visibility option is independent and can be updated without remounting the carousel. Progress uses the autoplay deadline: pause freezes it, Play resumes the remaining time, and the next slide gets a full display interval after its transition. Hover, keyboard focus and hidden tabs suspend playback. Explicit Play can resume while its button is hovered/focused; moving focus into another control pauses again. `pauseOnInteraction` defaults to `true`; use `false` to continue after manual navigation. See [Autoplay](src/plugins/autoplay/README.md) and [Controls](src/plugins/controls/README.md) for the API and localization options.

The counter displays the selected logical slide and total source count, for example `1 / 7`, or `0 / 0` for an empty carousel. Visual copies are excluded. In a finite multi-slide layout the final selection can be `6 / 7` because slide 7 is already visible beside slide 6. It is a slide counter, not a page count. `formatCounter(current, total)` customizes its text safely.

### Continuous gallery scrolling

`createAutoScroll()` moves slides at a constant speed in pixels per second. It uses the carousel's position and animation clock, so layouts and slide effects follow the movement. There is no display interval or snap after each slide.

```js
import { Carousel, createAutoScroll, createSwipe } from '@shelamkoff/carousel'

const scroll = createAutoScroll({ speed: 40, direction: 'forward' })
const gallery = new Carousel('#gallery', slides, {
  slidesPerView: 2.25,
  gap: 16,
  loop: true,
  plugins: [createSwipe({ mouse: true }), scroll],
})

scroll.stop() // Keep the current position.
scroll.start()
scroll.update({ speed: 80, direction: 'backward' })
```

Autoplay and continuous scrolling track touch, pen contact and primary mouse button presses. Both plugins ignore `pointerdown` events canceled by an earlier listener.

`forward` moves the gallery left in horizontal mode and up in vertical mode; `backward` moves it right/down. A loop moves continuously across its boundary. Finite navigation stops at the edge without wrapping; reversing direction resumes requested scrolling. Hover, focus, held pointers, a hidden tab and an active navigation transition suspend movement. After a gesture or navigation it resumes by default; `pauseOnInteraction: true` requires an explicit restart. Reduced-motion preferences pause scrolling by default, including explicit `start()` calls.

Use `getState()` and `autoscroll:state` to build a pause/resume button. The built-in `createControls()` time progress belongs to interval autoplay. `createAutoplay()` and `createAutoScroll()` cannot be installed together on one carousel. See [Auto scroll](src/plugins/autoScroll/README.md) for all options, lifecycle rules and the motion API.

[Try continuous scrolling in all four directions](https://shelamkoff.github.io/carousel/#continuous-example).

## Transitions

| Value | Effect |
| --- | --- |
| `'slide'` | Move the track to the next position. |
| `'fade'` | Cross-fade single-slide views; multi-slide views use track movement. |
| `'stairs'` | Vertical panels cover the viewport and leave in a staggered cascade. |
| `'stairs-horizontal'` | Eight horizontal rows sweep in alternating directions: left to right, then right to left. Backward navigation reverses the row stagger. |
| `'pixel'` | A grid of tiles covers and reveals the viewport in a deterministic order. |
| `'curtain'` | Two vertical halves close, then part horizontally. |
| `'diamond-wipe'` | A centered diamond expands to cover the viewport, then contracts. |
| `'directional-wipe'` | A diagonal edge crosses the viewport; backward navigation mirrors the sweep. |
| `'clock-wipe'` | A radial sector sweeps around the center; backward navigation reverses the rotation. |
| `'aperture-wipe'` | A rotating six-sided camera aperture closes and opens. |
| `'polka-dots'` | A wave of growing circles spreads from a corner; the grid adapts to the viewport. |
| `'grid-flip'` | 32 decorative tiles rotate in a staggered diagonal wave. |
| `'doorway'` | Two hinged decorative panels close and open with perspective. |
| `'water-drop'` | A circular wash with concentric ripples covers and reveals the slide. |

The reveal effects work across the whole viewport, including loop and multi-slide layouts. `transitionDuration` is the total time for both cover and reveal. The destination is shown when the panels fully cover the viewport. The panels are decorative: they do not clone slide contents or change form values and custom-element instances. All effects honor reduced motion.

The eight additional presets are native CSS interpretations of transition patterns. Grid flip and Doorway animate theme-colored panels; Water drop animates a circular cover and ripples. They do not distort photo textures or require WebGL, canvas snapshots, external image URLs, or additional dependencies. They also work with forms, video and arbitrary HTML. Each effect uses at most 64 decorative elements, measures geometry only when created, and shares the carousel's animation clock and cleanup lifecycle.

[Preview every effect in the live demo](https://shelamkoff.github.io/carousel/#transitions-example). Choose a preset to play it, adjust its duration and cover color, or use **Link to this effect** to share the selection.

```js
const carousel = new Carousel('#gallery', slides, {
  transition: 'pixel',
  transitionDuration: 800,
})

carousel.update({ transition: 'curtain' })
```

Set the reveal panel color with a CSS custom property on the host element:

```css
#gallery {
  --carousel-transition-color: #17181b;
  --carousel-transition-highlight: rgba(255, 255, 255, 0.18);
}
```

### Custom transitions

Pass a `CarouselTransitionDefinition` directly as `transition`; there is no global registration or core modification. Each navigation calls `create()` for a fresh renderer. The same definition can be shared by carousels and used in `update()` or breakpoints.

```js
const iris = {
  name: 'iris',
  create({ container, direction }) {
    const panel = container.ownerDocument.createElement('div')
    Object.assign(panel.style, {
      position: 'absolute', inset: '0',
      background: 'var(--carousel-transition-color, #17181b)',
    })
    container.appendChild(panel)
    return {
      render(progress) {
        const cover = progress < 0.5 ? progress * 2 : (1 - progress) * 2
        const eased = cover * cover * (3 - 2 * cover)
        panel.style.clipPath = `circle(${eased * 75}% at 50% 50%)`
      },
    }
  },
}

carousel.update({ transition: iris, transitionDuration: 800 })
carousel.on('transition:error', ({ name, error }) => console.error(name, error))
```

`container` is an owned, clipped, inert decorative layer; create elements with its `ownerDocument`. `direction` is `1` for forward movement and `-1` for backward movement, including loop wraps. The iris is symmetric and does not need direction. Work only inside this layer; do not move or clone live slides. Its children inherit the carousel's theme.

`create()` and `render()` are synchronous. Progress runs from `0` to `1`: the layer must be clear at both ends and fully cover the viewport at `0.5`. Carousel renders that exact boundary before switching slides, even if a frame is delayed. It owns the clock, duration, reduced motion, interruption and events. Reduced motion or a zero duration skips factory creation and completes navigation immediately. On viewport resize the pending destination is settled and the effect is removed.

An optional `destroy()` releases resources created outside the layer, such as observers or third-party instances; the layer itself is removed automatically. Cleanup also runs on cancellation, failure, and if a factory synchronously updates or destroys the carousel before returning. A throwing factory must release any external resources it allocated before it could return a cleanup hook. Errors are reported through `transition:error`; setup/render failures (including definition accessors and owner construction) settle the current destination immediately. If failed setup does not provide a readable name, the error is attributed to `custom`. After the layer is created, renderer and cleanup errors use that owner’s captured name rather than rereading the mutable definition. A callback that has already updated or destroyed the carousel takes precedence, so obsolete work never completes afterward. Definitions and their renderers are trusted application code, like slide factories and plugins.

### Transitions between slide surfaces

Surface transitions animate inert DOM snapshots of the outgoing and incoming logical slides. Use the exported factories or provide a `CarouselSurfaceTransitionDefinition`:

```js
import { createSurfaceCrossfade, createSurfacePageTurn } from '@shelamkoff/carousel'

carousel.update({ transition: createSurfaceCrossfade(), transitionDuration: 700 })
carousel.update({ transition: createSurfacePageTurn({ perspective: 1200 }) })

const surfaceFade = {
  kind: 'surfaces',
  name: 'surface-fade',
  commitAt: 1,
  createSurfaces({ from, to }) {
    return {
      render(progress) {
        from.style.opacity = String(1 - progress)
        to.style.opacity = String(progress)
      },
    }
  },
}
carousel.update({ transition: surfaceFade })
```

`createSurfaces(context)` receives a frozen context with `container`, `from`, `to`, `fromIndex`, `toIndex`, `direction`, `orientation` and `viewportSize`. Each call owns fresh surfaces and a fresh renderer. Work inside these supplied surfaces; the core keeps the live slides attached and temporarily hides their track. A pointer-enabled viewport also prevents native hits on the hidden original slides, even when their descendants explicitly enable pointer events. The live keyboard focus and author styles are retained, and viewport gestures and carousel controls remain available. Surface transitions share duration, cancellation, errors, cleanup and reduced-motion behavior with cover transitions.

`commitAt` is a finite value in `0…1`, defaulting to `1`. The core renders that exact boundary and commits the logical destination there; there is no required opaque midpoint. Both factories accept optional `name` and `commitAt`; page turn also accepts a positive finite `perspective` in pixels, defaulting to `1200`. Each factory reads the options it uses once when creating the definition, rather than re-reading them during navigation.

These are DOM snapshots of two logical slides, not a bitmap of the full multi-slide viewport. Form values and canvas pixels are copied where available, while original form state and listeners stay on their live nodes. Media playback does not transfer to a snapshot; embedded frames are represented by placeholders. Choose a cover transition when the entire live viewport should remain the visual subject of the effect.

## Navigation geometry, layouts and content effects

The extension points can be combined: `geometry` measures physical navigation, `layout` maps it to visual positions, `createSlideEffect()` animates slide contents, and `transition` animates a cover or slide surfaces during navigation. They use the core position and clock; no transform parsing or separate `requestAnimationFrame` loop is needed.

### Physical navigation geometry

```js
const variableGeometry = {
  name: 'variable-cards',
  measure({ slides, viewportSize, gap }) {
    let offset = 0
    return {
      slides: slides.map(({ meta }) => {
        const size = Math.max(1, viewportSize * (meta?.wide === true ? .85 : .55))
        const measured = { offset, size }
        offset += size + gap
        return measured
      }),
    }
  },
}

carousel.update({ geometry: variableGeometry, layout: 'standard' })
carousel.updateSlide(0, { meta: { wide: true } })
```

`measure(context)` runs synchronously when physical geometry is measured, including configuration, collection and viewport-size changes. Its frozen context contains `viewportSize`, `count`, logical `slidesPerView`, `gap`, `orientation` and ordered `slides` descriptors with `{ index, id?, meta? }`. It has no content or DOM fields. Metadata is a shallow frozen copy; nested application values are not recursively frozen. Keep measurement pure: calculate from these inputs, without DOM reads, callbacks that mutate the carousel, or asynchronous work.

| Result field | Contract |
| --- | --- |
| `slides` | Exactly `count` ordered `{ offset, size }` records, with finite non-negative values and nondecreasing offsets. |
| `snapPoints?` | Exactly `count` finite non-negative positions; defaults to slide offsets. The first is `0`, and nonzero geometry requires strictly increasing snaps. Fully zero geometry may contain repeated zeros. |
| `loopLength?` | Defaults to the greatest slide end plus `gap`. Must contain every slide and be greater than the last snap for nonzero geometry. Empty or repeated-zero geometry has a zero cycle. |
| `maxPosition?` | Finite non-negative bound no greater than the last snap. Defaults to `min(lastSnap, max(0, greatestSlideEnd - viewportSize))`; the final finite destination may be clipped to it. |

A finite carousel constructed in a hidden or detached container with a valid all-zero custom measurement keeps its logical `startIndex` until physical bounds become available. On the first usable measurement it clamps to the actual last destination, including an intentionally zero geometry in a measurable viewport.

The resulting model drives navigation, drag resistance, snap-back, page targets and loop positioning. `getNavigationGeometry()` returns its immutable snapshot: `slides`, `snapPoints`, `bounds`, `maxPosition`, `lastIndex` and `loopLength`, plus `indexToPosition()`, `positionToIndex()`, `logicalPosition()`, `normalize()`, `shortestDelta()`, `directedDelta()`, `progress()` and numeric `getSlots()`. Pass `true` as the loop argument when resolving loop positions. `logicalPosition()` interpolates between physical snaps, so effects can use continuous logical progress with unequal slide sizes. The model's `step` and `slideSize` describe the canonical uniform fallback; use its methods for custom geometry rather than multiplying an index by `step`.

With custom geometry, `slidesPerScroll: 'auto'` resolves the nearest snap one physical viewport away, advancing to the next slide when a single large card would otherwise keep the same target. Numeric `slidesPerScroll` values remain logical index steps. Arrows, pagination, autoplay and swipe use the same resolved targets.

The callback's entire result is validated before adoption, including sparse arrays, non-finite values and Promise/thenable returns. Errors emit `geometry:error` and use uniform geometry until the next rebuild. A viewport resize replaces the measurements and settles an active navigation to its pending logical destination. Unchanged content is retained. Metadata patches remeasure when a custom geometry is configured, since measurements may depend on metadata; that path can cancel the current motion. Set `geometry: undefined` through `update()` to return to uniform geometry.

### Numeric layout contract

```js
const compactLayout = {
  name: 'compact',
  visibleSlides: 3,
  render({ slides }) {
    return slides.map(slide => ({
      offset: slide.offset * 0.9,
      size: slide.size * 0.85,
      progress: slide.progress,
    }))
  },
}

carousel.update({ layout: compactLayout, slidesPerView: 1.6, transition: 'slide' })
```

`CarouselLayoutDefinition.render(context)` is synchronous. Its frozen input contains `position`, continuous `logicalPosition`, `step`, `viewportSize`, `gap`, `count`, `loop`, `orientation`, and an ordered `slides` array. Each visual slot contains `index`, `copy`, `isCopy`, `offset`, `size`, and `progress`; `copy: 0` is the original. Short loops can include inert visual copies of the same logical slide. The callback receives numbers and flags, without DOM nodes.

Return one `{ offset, size, progress? }` record for **every input slot, in the same order**, including copies. `offset` is relative to the viewport's leading edge and `size` is the main-axis dimension, both in CSS pixels. Values must be finite and `size` must be non-negative. Omitted `progress` retains the canonical signed distance in logical slide steps. The core applies the geometry along the current horizontal or vertical axis.

The layout changes presentation using the measured navigation geometry. Optional positive `visibleSlides` requests enough visual coverage for short loops without changing logical page size or navigation targets. Use `geometry` to change physical snap distances and bounds, and `slidesPerScroll` to choose the logical navigation step. Definitions can be used at construction, in `update()` and in breakpoints. The built-in `fade` requires `layout: 'standard'`; it crossfades when logical `slidesPerView <= 1`, while larger logical views use positional movement.

An invalid return or throwing callback emits `layout:error` and uses the unmodified measured slots until the next rebuild. The whole return is validated before any geometry is applied. Treat the callback as a pure calculation: avoid layout reads, asynchronous work and DOM changes inside it.

Horizontal absolute layouts measure the fractional slide border-box height in CSS pixels, independent of visual transforms. For horizontal custom layouts in loop mode, the content-driven track height includes originals and positive-sized visual copies that have intersected the viewport at least once in the current layout generation. Their measured heights continue to participate until the copy/layout rebuild, so passing a copy out of view does not by itself shrink the track. Content resize can shrink or grow it. Never-visible and zero-width copies do not inflate the height; standard and vertical layouts keep their existing sizing rules.

### Effects on slide contents

```js
import { createSlideEffect, createFocusEffect } from '@shelamkoff/carousel'

const captionEffect = createSlideEffect({
  name: 'caption',
  create({ setStyle }) {
    return {
      render(frame) {
        for (const slide of frame.slides) {
          const caption = slide.element.querySelector('.caption')
          const distance = frame.reducedMotion ? 0 : (1 - slide.focus) * 24
          setStyle(caption, 'translate', `0 ${distance}px`)
          setStyle(caption, 'opacity', String(0.65 + slide.focus * 0.35))
        }
      },
    }
  },
})

carousel.use(captionEffect)
const focusEffect = createFocusEffect({
  selector: '.card', scale: 0.92, opacity: 0.7, offset: 12,
})
carousel.use(focusEffect)

// Remove either effect and restore the inline properties it owns.
carousel.unuse(captionEffect.name) // name is 'effect:caption'
```

An effect is a regular removable plugin. `create()` receives the carousel `root`, `viewport` and managed `setStyle(element, property, value)`. Return a synchronous `render(frame)` and optional `destroy()`. Rendering runs initially and on core updates, including navigation, dragging, resizing, lazy rendering and collection changes. It does not poll while idle.

Use `setStyle` with CSS property names such as `'opacity'`, `'translate'` or `'--caption-focus'`. A `null` element is ignored; a `null` value releases that property. Ordinary CSS properties can be applied to owned content descendants. Core positioning elements—the root, viewport, track and slide wrappers—accept only CSS custom properties. Nested carousels and unrelated page elements are outside the effect's scope. Managed styles restore during rebuild, removal or failure; other active effect owners and newer application writes are preserved. Release properties from targets your effect stops using. Shorthands with independently readable CSSOM values share ownership with their longhands. If the browser retains a shorthand atomically (for example, a pending `var()` substitution), or an empty string removes a shorthand, avoid composing that write with overlapping longhand effects.

Changes to the owning window’s reduced-motion preference publish a fresh render snapshot even while idle, without changing the slide index, position or layout. Effects can therefore adapt immediately; the configured duration policy still governs new navigation commands.

`createFocusEffect()` is a ready-made example of this contract: inactive `scale` defaults to `0.9`, `opacity` to `0.6`, and cross-axis `offset` to `0`. Scale and opacity must be within `0…1`. Without `selector`, it targets each slide's direct children. Both direct children and selector matches exclude nested carousel roots and their descendants, leaving those to their own effect owner. An optional `name` permits several independently removable focus effects. Each factory captures its configuration; the captured selector still matches the current slide DOM on every render. Reduced motion disables its scale and displacement; custom effects should also check `frame.reducedMotion` for their own motion.

Effect creation, rendering and cleanup must be synchronous. Creation or render failures emit `effect:error`, retire the failed effect renderer and restore its managed styles. Remove and reinstall the plugin to retry. `destroy()` must release external observers, listeners or other resources allocated by the effect; a throwing factory must clean up resources it allocated before it could return `destroy()`.

### Render snapshots

`carousel.getRenderState()` returns a frozen `CarouselRenderState` snapshot, or `null` after destruction. Subscribe to `render` for updates. It describes the latest core frame and contains live element references without reading their bounding rectangles:

| Field | Meaning |
| --- | --- |
| `position`, `step`, `viewportSize`, `orientation` | Physical position, canonical uniform fallback step, viewport main-axis size and axis. |
| `index`, `selectedIndex`, `fromIndex` | Current logical position index, selected destination, and transition origin. |
| `phase`, `direction`, `transitionProgress` | `'idle'`, `'drag'`, `'animation'` or `'scroll'`; direction `-1`, `0` or `1`; linear progress `0…1`, or `null` outside a bounded animation. |
| `revision`, `reducedMotion` | Structural render revision and the current motion preference. |
| `slides` | Ordered visual slots, including inert loop copies. Each exposes `element`, `index`, `copy`, `isCopy`, `offset`, `size`, `progress`, `focus` and `visible`. |

`progress` is the signed distance from focus; `focus = max(0, 1 - abs(progress))`. `visible` is the intersecting fraction of the slot's size, not an occlusion or painted-pixel measurement. Use `isCopy` when attaching behavior: copies are decorative, and `getSlideElements()` returns originals only. Frozen snapshots do not freeze the referenced DOM elements. `render:reset` announces that structure or managed styles are about to be rebuilt; discard cached descendants then. Its optional `{ indices }` scope identifies retained logical slides whose content is changing, including their visual copies; no payload means a full reset. Plugins may always perform a full reset, while scoped cleanup avoids disturbing unrelated content. `createSlideEffect()` keeps its conservative full managed-style reset.

Expand and custom layouts also expose `--carousel-slide-progress`, `--carousel-slide-focus` and the compatibility alias `--carousel-expand-focus` on their slide wrappers for CSS-driven content styling.

[Try keyed mutations, custom geometry and effect toggles](https://shelamkoff.github.io/carousel/demo-assets/api.html).

## Theming

Set `--carousel-*` properties on the element passed to `new Carousel()`, a theme wrapper, or `:root`. The generated carousel inherits them. Defaults are fallbacks at each use site, so a theme can be declared before or after the library stylesheet without `!important` or selectors tied to the internal markup.

```css
#gallery {
  --carousel-radius: 12px;
  --carousel-arrow-bg: #202733;
  --carousel-arrow-bg-hover: #344258;
  --carousel-arrow-color: #f4f7fc;
  --carousel-arrow-color-hover: #fff;
  --carousel-arrow-border: 1px solid #526078;
  --carousel-arrow-radius: 8px;
  --carousel-dot-bg: #66748a;
  --carousel-dot-bg-hover: #c4d7ff;
  --carousel-dot-bg-active: #9abaff;
  --carousel-thumb-border-color-active: #9abaff;
  --carousel-focus-color: #9abaff;
  --carousel-transition-color: #202733;
}

@media (max-width: 480px) {
  #gallery {
    --carousel-arrow-size: 32px;
    --carousel-arrow-icon-size: 18px;
    --carousel-thumb-width: 48px;
    --carousel-thumb-height: 32px;
  }
}
```

Changing a host class, data attribute, or custom property updates the theme immediately; no `carousel.update()` call is needed. Each host can have its own theme. Host styles also survive carousel rebuilds and destroy/remount cycles.

[Try Light, Dark and Compact themes in the live demo](https://shelamkoff.github.io/carousel/#theming-example).

### Theme properties

All names below have the `--carousel-` prefix.

| Properties | Defaults and purpose |
| --- | --- |
| `radius`, `transition-color` | Viewport clipping radius `0`; reveal panels `#17181b`. |
| `transition-highlight` | `rgba(255, 255, 255, 0.18)`; aperture blades, tile edges, doorway lighting and ripples. |
| `vertical-height` | `400px`; vertical viewport height when `viewportHeight` is omitted. |
| `controls-align`, `controls-gap`, `controls-padding` | `center`, `12px`, `12px 0`; overlay padding defaults to `6px 12px`. |
| `controls-bg`, `controls-color`, `controls-border`, `controls-radius`, `controls-offset` | Background, foreground, border and corner radius; overlay edge offset `12px`. |
| `play-size`, `play-icon-size`, `play-radius`, `play-border` | `40px`, `20px`, `50%`, `1px solid currentColor`. |
| `play-bg`, `play-bg-hover`, `play-color`, `play-color-hover` | Playback button surfaces and colors; icon inherits `currentColor`. |
| `progress-size`, `progress-stroke`, `progress-color`, `progress-track` | Ring `32px`, stroke `3`, foreground `currentColor`, track gray at 25% opacity. |
| `progress-width`, `progress-height`, `progress-radius` | Bar `96px` × `4px`, radius `999px`. |
| `counter-color`, `counter-size`, `counter-weight` | Inherited color, `14px`, `500`; tabular numerals. |
| `arrow-size`, `arrow-icon-size`, `arrow-offset` | Button `40px`, built-in SVG `24px`, distance from the viewport edge `12px`. |
| `arrow-bg`, `arrow-bg-hover` | `rgba(255, 255, 255, 0.9)` / `#fff`. |
| `arrow-color`, `arrow-color-hover` | `#333` / `#111`; built-in icons use `currentColor`. |
| `arrow-border`, `arrow-radius` | `none` / `50%`. |
| `arrow-shadow`, `arrow-shadow-hover` | `0 2px 8px rgba(0, 0, 0, 0.15)` / `0 4px 12px rgba(0, 0, 0, 0.2)`. |
| `dots-gap`, `dots-padding` | `8px` / `12px 0`. |
| `dot-size`, `dot-width`, `dot-height` | Size `10px`; width and height fall back to size, allowing pill-shaped dots. |
| `dot-bg`, `dot-bg-hover`, `dot-bg-active` | Black with opacity `0.2` / `0.4` / `0.7`. |
| `dot-radius`, `dot-scale-active` | `50%` / `1.2`. |
| `thumb-width`, `thumb-height` | Override the plugin's numeric `width` / `height` options (`60px` / `40px` by default). Dimensions include the border. |
| `thumb-gap`, `thumb-padding` | `6px` / `8px 0`; padding applies to the bottom strip. |
| `thumb-border-width`, `thumb-border-color`, `thumb-border-color-active` | `2px` / `transparent` / `#333`. |
| `thumb-radius`, `thumb-opacity`, `thumb-opacity-hover`, `thumb-opacity-active` | `4px` / `0.6` / `0.9` / `1`. |
| `focus-color`, `focus-width`, `focus-offset` | `currentColor` / `2px` / `3px`; keyboard focus on the region and controls. |
| `control-duration`, `control-timing` | `200ms` / `ease`; visual state changes on arrows, dots, thumbnails and playback buttons. |
| `lazy-fade-duration` | `300ms`; the lazy-content appearance animation. |

For a complete custom design, style `.carousel__arrow`, `.carousel__dot` and `.carousel__thumb` with ordinary CSS after the library stylesheet. Selected dots and thumbnails expose `.carousel__dot--active`, `.carousel__thumb--active` and `aria-current="page"`; hover and keyboard focus use the usual pseudo-classes. Custom arrow HTML keeps its own dimensions; the icon-size token applies only to the built-in `.carousel__arrow-icon`. Slide contents are application-owned and can use your existing typography, backgrounds and spacing.

Keep slide geometry in the JavaScript options: `geometry`, `layout`, `gap`, `slidesPerView`, `slidesPerScroll` and `breakpoints`. Navigation duration is `transitionDuration`; `control-duration` only styles controls. `--carousel-gap` reflects the resolved JS gap for internal effects, and should not be used to change layout. The old, unused `--carousel-transition-duration` and `--carousel-transition-timing` declarations are no longer advertised. Avoid overriding positioning and transforms on the track and slide wrappers. All built-in decorative motion respects reduced motion.

## Public API

| Method | Result | Description |
| --- | --- | --- |
| `use(plugin)` | `this` | Installs a plugin. Plugin names must be unique. |
| `unuse(name)` | `boolean` | Removes a plugin and runs cleanup; returns `false` if no such plugin is installed. |
| `getPlugin(name)` | plugin or `undefined` | Returns the installed public plugin object. |
| `next()` / `prev()` | `void` | Moves by the resolved scroll step. |
| `goTo(index)` | `void` | Navigates to a logical slide index. |
| `getIndex()` | `number` | Current logical index (including in loop mode). |
| `getRealIndex()` | `number` | Alias for `getIndex()`, retained for integrations. |
| `getSlide(index?)` | slide or `null` | Returns a logical slide; omitting the index returns the current slide. |
| `getSlides()` | `SlideData[]` | Returns a defensive array copy of slides. |
| `getSlideCount()` | `number` | Number of logical slides, excluding decorative copies. |
| `getSlideElement(index?)` | element or `null` | Returns the original slide wrapper; defaults to the current logical slide. |
| `getSlideElements()` | `HTMLElement[]` | Defensive array of original slide wrappers in collection order. |
| `getRenderState()` | snapshot or `null` | Latest immutable numeric frame with references to visual elements. |
| `getNavigationGeometry()` | model or `null` | Immutable physical sizes, snap points, bounds and position/index conversion methods. |
| `updateSlide(index, patch)` | `void` | Shallow-merges supplied fields. Content replacement affects only that slide; `id` stays fixed. |
| `moveSlide(from, to)` | `void` | Moves a slide to its final array index and retains the selected slide by identity. |
| `setSlides(slides)` | `void` | Reconciles the collection by `id`, or object identity for slides without an `id`. |
| `refresh(index?)` | `void` | Explicitly resets one slide's content, or the whole collection when omitted. Lazy slides render again when requested. |
| `addSlide(slide, index?)` | `void` | Adds a slide and rebuilds the layout. |
| `removeSlide(index)` | `void` | Removes a logical slide and keeps the remaining index valid. |
| `update(options)` | `void` | Updates layout and behavior while retaining unchanged content. `plugins` and `startIndex` are rejected. |
| `on(event, handler)` | unsubscribe function | Subscribes to an event. |
| `off(event, handler)` | `void` | Removes this handler’s persistent and pending one-time registrations for this event; other handlers and events are unchanged. |
| `once(event, handler)` | unsubscribe function | Subscribes for one emission. |
| `destroy()` | `void` | Cancels animations, destroys plugins, removes generated DOM and listeners. |

Do not call methods after `destroy()`. Create a new instance if the host needs to mount the carousel again.

### Changing slides without remounting

```js
// Give slides stable ids when the application produces new data objects.
const slides = [
  { id: 'forest', content: renderForest, meta: { title: 'Forest' } },
  { id: 'coast', content: renderCoast, meta: { title: 'Coast' } },
]
const carousel = new Carousel('#gallery', slides, { loop: true })

carousel.updateSlide(0, { meta: { title: 'Updated title' } }) // retains content
carousel.updateSlide(1, { content: renderNewCoast })          // replaces only coast
carousel.moveSlide(0, 1)                                    // final order: coast, forest
carousel.setSlides(carousel.getSlides().reverse().map(slide => ({ ...slide })))
carousel.update({ gap: 24 })                                // retains content
carousel.refresh(carousel.getIndex())                       // resets selected content
```

`renderForest`, `renderCoast` and `renderNewCoast` above are application functions returning an `HTMLElement` or an owned content instance. For a retained identity, `setSlides()` keeps content and its resource when its `content` value/reference is unchanged. New inline render functions count as changed content, even if they produce the same markup. Metadata-only patches preserve input values and listeners; `meta` is replaced as a whole, not recursively merged. Supplying `content` to `updateSlide()` deliberately refreshes that slide, even if its value/reference is unchanged. Use mutations rather than editing objects returned by getters; the returned array is copied, its slide objects are not deep-cloned.

Ids cannot be changed by `updateSlide()`. Use `setSlides()` to replace an identity. Duplicate or invalid ids reject the mutation. `updateSlide()`, `moveSlide()` and indexed `refresh()` require existing non-negative integer indices and throw `RangeError` otherwise. `moveSlide()` uses the final index after removal and does nothing when both indices match. `addSlide()` appends by default; a supplied integer is clamped to `0…count`. `removeSlide()` ignores invalid indices.

Reordering and reconciliation retain the selected identity when possible. Removing it selects the item at the previous index, clamped to the available range and finite navigation bounds. `setSlides([])` is supported, and slides can be added afterward. Structural collection changes, content replacement and refresh cancel an active transition and reconcile synchronously. A targeted metadata or thumbnail update preserves the current animation, except metadata changes with a custom geometry, which require measurement. Mutations emit `slides:change`; observe that event for collection changes rather than expecting `slide:change` navigation events. Original wrapper elements are reused for retained identities; content replacement or `refresh()` intentionally replaces their descendants. Where available, native atomic DOM moves also retain browser-managed state during reordering.

## Events

Carousel and plugin-context `on()` / `once()` listeners are invoked without an owning receiver (strict functions receive `this === undefined`). Bind methods that depend on their instance and keep the bound function for `off()`, or use the returned unsubscribe function.

| Event | Payload |
| --- | --- |
| `slides:change` | `{ type, previousCount, count, index, updated?, fields? }`; `type` is `'add'`, `'remove'`, `'update'`, `'move'`, `'set'` or `'refresh'`. Point updates include the affected indices and supplied `'content'`, `'lazy'`, `'meta'` or `'thumb'` fields. |
| `render` | `CarouselRenderState`; shared core frame for position-driven effects. |
| `render:reset` | Optional `{ indices: readonly number[] }` for retained point updates; no payload for a full rebuild. |
| `geometry:error` / `layout:error` / `effect:error` | `{ name, error }`; failed physical measurement, visual layout or content effect. |
| `slide:beforeChange` | `{ fromIndex, toIndex }` |
| `slide:change` | `{ index, prevIndex, slide }`. `slide` includes any metadata and thumbnail updates made in `transition:end` handlers. |
| `transition:start` | `{ fromIndex, toIndex }` |
| `transition:end` | `{ index }` |
| `motion:idle` | `{ index, position, reason: 'complete' \| 'cancel' }`; settled navigation, snapback, continuous-scroll boundary or cancellation. |
| `transition:error` | `{ name, error }` |
| `resize` | `{ slidesPerView }` |
| `autoplay:start` / `autoplay:stop` | no payload |
| `autoplay:state` | `{ available, active, paused, running, interval, remaining, progress }`; emitted on state changes, not every frame. |
| `autoscroll:state` | `{ available, active, paused, running, speed, direction, reducedMotion }`; continuous-scroll state changes, not every frame. |
| `slide:lazyload` | `{ index, element }` |
| `slide:error` | `{ index, error, phase, slide }` |
| `destroy` | no payload |

Rendering and lazy-load failures are isolated to the affected slide. After construction they are reported through `slide:error`. Initial synchronous render failures are logged to the console because a consumer cannot subscribe until the constructor returns. The event's `phase` distinguishes render from cleanup; `slide` identifies the original source whose content or resource failed. For cleanup, `index` is the retiring wrapper's last known logical index, which may no longer correspond to that source in the current collection. Use `slide` (or its explicit id) for error attribution.

`motion:idle` is a lightweight lifecycle notification: subscribing does not create per-slide render snapshots. It is coalesced into a microtask after synchronous callbacks finish and is suppressed if replacement motion is still active or the carousel was destroyed. Completed navigation (including zero duration), snapback and a continuous scroll reaching its finite boundary report `'complete'`; cancelling animation, dragging or continuous motion reports `'cancel'` with the final rendered coordinate, without claiming that a destination was reached. Cancellation does not emit `transition:end` or `slide:change`. An already idle `stopAnimation()` is silent. Use this event to resume external work after gesture or animation cancellation; use `render` when each frame is required.

## Built-in plugins

- [Arrows](src/plugins/arrows/README.md) — previous and next buttons; edge hiding is enabled by default, hover reveal is opt-in.
- [Dots](src/plugins/dots/README.md) — clickable pagination.
- [Thumbnails](src/plugins/thumbnails/README.md) — bottom or side thumbnail navigation.
- [Keyboard](src/plugins/keyboard/README.md) — focus-scoped arrow keys by default; document-wide handling is opt-in.
- [Swipe](src/plugins/swipe/README.md) — touch, pointer, resistance, and optional mouse drag.
- [Autoplay](src/plugins/autoplay/README.md) — interval playback with hover and interaction pausing.
- [Auto scroll](src/plugins/autoScroll/README.md) — continuous gallery movement with speed, direction and pause/resume control.
- [Controls](src/plugins/controls/README.md) — optional Play/Pause, circular or bar time progress, and slide counter.
- [Lazy load](src/plugins/lazyload/README.md) — observer-based image loading and configurable preloading.
- [Parallax](src/plugins/parallax/README.md) — position-driven visual offset.

Use `createArrows({ hideOnIdle: true })` to slide arrows out towards their respective edges when the pointer leaves the slide viewport. Hover or visible keyboard focus reveals them again. Controls stay visible on touch and mixed-input devices; reduced motion is respected. The default is `false`. [Try the hover-reveal demo](https://shelamkoff.github.io/carousel/#hover-arrows-example).

The keyboard plugin leaves same-axis arrow keys native to actual scrollable descendants on the event path within the carousel, including at their scroll boundary. Home/End still navigate the carousel.

Tabbing or focusing a control in an off-screen slide brings that slide into view immediately, keeping the logical index, native scroll and rendered position synchronized. Live inputs, values, listeners and Shadow DOM are preserved. Focusing an already-visible control keeps the current multi-slide page. This behavior is part of the core and does not require the keyboard plugin. For custom geometry cards larger than the viewport, focus can reveal an off-screen control by moving the physical position within that card while preserving its logical index. Native overflow scrolling remains at zero, even on the last or only card. A subsequent navigation command returns to the ordinary snap model; normal geometry bounds and snap destinations are unchanged.

Install a plugin in `plugins` or with `use()`, and remove it with `unuse(plugin.name)`. Removal runs `destroy()`, unsubscribes owned callbacks and revokes the retired context's mutation commands, so queued callbacks cannot keep controlling the carousel. A removed instance can be installed again. A stateful plugin instance may belong to only one live carousel; create a fresh plugin object for every concurrent carousel.

## Creating a plugin

A plugin has a unique `name`, `install(context)`, and optional `destroy()`:

```js
export function createProgressPlugin() {
  let element = null

  return {
    name: 'progress',

    install(context) {
      element = document.createElement('output')
      element.className = 'carousel-progress'
      element.setAttribute('aria-live', 'polite')

      const render = () => {
        element.textContent = `${context.getRealIndex() + 1} / ${context.getSlideCount()}`
      }

      context.getRoot()?.append(element)
      context.on('slide:change', render)
      context.on('slides:change', render)
      context.on('resize', render)
      render()
    },

    destroy() {
      element?.remove()
      element = null
    },
  }
}
```

The frozen context exposes owned event subscriptions, navigation and collection commands, read-only state and resolved options, live DOM getters, position methods for gesture/effect plugins, `getRenderState()` and `refreshLayout()`. `getPlugin(name)` returns an already installed optional plugin or `undefined`. Context subscriptions are removed automatically. The plugin must still release its own DOM, global listeners, observers, timers, animation frames, object URLs, and third-party instances in `destroy()`.

`renderSlide(index)` returns `true` when the current request has live content, including an already rendered slide. It returns `false` if rendering cannot complete. A request from a revoked plugin context returns `false` without materializing content.

Use `getNavigationGeometry()` for physical positions, `getNavigationTarget(1 | -1, fromIndex?)` for a resolved next or previous destination, and `getPageTargets(anchorIndex?)` for pagination. They use the core's bounds and loop rules and support variable geometry. `goToAfterDrag(index, fromIndex)` completes a gesture using the logical index captured at pointer down.

`getStep()` returns the nominal slide step in pixels. `getLoopEngine()` returns the loop adapter or `null` in finite mode.

For a custom continuous-motion controller, `startContinuousScroll(velocity)` requests the core animation clock using signed pixels per second. It returns an owned `{ isRunning(), stop() }` handle, or `null` when navigation/dragging is active or there is no movement in that direction. Revoking the plugin context stops its motion; an obsolete handle cannot stop replacement navigation. The render phase is `'scroll'` and `transitionProgress` is `null`. Crossing a nearest-slide boundary emits `slide:change`; continuous movement does not synthesize per-slide `slide:beforeChange` or transition start/end events. The built-in Auto scroll plugin adds user preferences, pause policies and state notifications to this lower-level primitive.

If `install()` throws, the carousel rolls back context subscriptions and invokes the plugin cleanup. Make `destroy()` safe after partial installation.

Plugin `install()` and `destroy()` are synchronous. Returning a Promise or thenable throws a `TypeError`. The carousel handles rejections, rolls back failed installations, and revokes the context on removal. Plugins own any asynchronous work they start and cancel it in `destroy()`.

## Verification

Run `npm ci` for the locked development dependencies, then `npm run check` to execute the Node regression suite, check the public TypeScript API, and rebuild the ESM package and local demo dependency. GitHub Actions checks Node 20.19, 22 and 24, and rejects an out-of-date committed distribution. The committed `dist` also supports Git installs with lifecycle scripts disabled.

Run `npx playwright install chromium` once, then `npm run test:browser` for Chromium integration tests of navigation, forms, same-origin iframes, live examples and lifecycle cleanup. To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable. The diagnostic page is available at `/tests/browser/lifecycle.html` with `npm run demo`.

## Performance and large collections

The ordinary finite `standard` layout moves one track in O(1) JavaScript per frame when no `render` consumer requests per-slide state. It still mounts every slide wrapper and eager content. Loop positioning, custom geometry/layouts and effects that consume `frame.slides` process the whole visual collection; their frame cost grows with its size. A large DOM also has browser layout and memory costs even when navigation JavaScript is cheap.

Use `updateSlide(index, patch)` for point changes. Metadata/thumbnail-only updates keep the fast path unless custom geometry depends on metadata. Use one keyed `setSlides(nextSlides)` for a group of collection changes, keeping stable IDs and unchanged content references to retain live nodes. Parallax uses scoped resets for point content replacement, refresh and lazy materialization. A full structural/layout reset still reconciles all of its wrappers. `createLazyLoad()` defers content and image loading while retaining wrappers and previously loaded content; it does not virtualize the DOM.

Run the reproducible browser benchmark after installing the development dependencies and Chromium:

```bash
npm run benchmark -- --output performance-results.json
# Shorter focused run or an existing Chromium installation:
npm run benchmark -- --counts 100,1000 --scenarios finite_plain,finite_parallax --browser /path/to/chromium
```

The default matrix covers 10, 100, 1000 and 5000 cards in finite, loop, custom geometry/layout, focus and parallax modes. It records constructor time, the remaining layout flush, point updates, reverse reconciliation, native rAF render time/intervals, DOM counts, raw samples and environment metadata. Cards contain 19 elements and no network images. Each case uses a fresh sandboxed Chromium process. Run comparable checkouts serially on the same machine without other CPU-heavy work; `--repo` selects another checkout. `npm run benchmark -- --help` describes sampling and other options. Small-sample p95 is descriptive, and cloud/headless results do not define a universal slide limit or guarantee a display frame rate.

DOM virtualization is not currently implemented. For an application with thousands of rich cards, assess both startup/DOM cost and per-frame work before choosing it. An opt-in virtual renderer would need an explicit mounted-range contract, overscan, geometry for unmounted slides, focus/transition pinning and content unmount/remount semantics. Existing DOM getters, full-frame effects and arbitrary custom layouts cannot silently become a visible subset. CSS rendering containment can reduce some browser work, but it does not remove DOM nodes or full-array JavaScript processing. The staged [virtualization TODO plan](TODO-virtualization.md) records the contracts, compatibility decisions and acceptance checks required before implementation.

## Security boundary

String `slide.content` and custom arrow HTML are inserted as HTML. They must contain trusted developer-controlled markup. For user-controlled content, build an element with `textContent` or sanitize the value before passing it to the carousel.

## Demo

[Open the live demo](https://shelamkoff.github.io/carousel/) to try responsive horizontal/vertical layouts, fractional `1.15` / `2.25` views, continuous scrolling in four directions, themed playback controls, time progress, slide counters, autoplay, fade, thumbnails, parallax, custom themes, hover-reveal arrows, fixed scroll steps, auto-height media, dynamic collections, lazy rendering, all 12 cover transitions and an application-defined iris transition. The demo's JavaScript and illustrations are served locally; no third-party CDN is needed at runtime.

The [Slide API playground](https://shelamkoff.github.io/carousel/demo-assets/api.html) demonstrates targeted updates, keyed collection replacement, reordering, explicit refresh, variable physical slide sizes, visual layouts and removable caption/focus/parallax effects. It also offers surface crossfade and page turn, and counts live content owners and cleanup calls. Type in a card to inspect state preservation while changing the collection and layout.

GitHub Pages is published by `.github/workflows/pages.yml` on pushes to `master`, the configured Pages source branch. The workflow tests and builds the project, then stages only `index.html`, runtime JavaScript, CSS and demo assets through `scripts/build-pages.mjs`. It deploys a static artifact without Jekyll. `/version.json` records the deployed commit SHA. Generated staging directories live outside the repository.

The repository also has GitHub's automatic branch Pages workflow. Before publishing the staged demo, `scripts/wait-for-branch-pages.mjs` waits for that workflow to finish for the same commit, then checks that `master` still points to this version. This prevents the automatic branch deployment from overwriting the clean demo artifact and skips obsolete queued versions. A missing run or API failure stops publication with a bounded timeout instead of silently racing another deployment. If changing Pages from a branch source to GitHub Actions in repository settings, update this gate alongside that change.

To run the same demo locally:

```bash
npm install
npm run demo
```

Open `http://127.0.0.1:4173/`.

## Package exports

- `@shelamkoff/carousel` — JavaScript API and TypeScript declarations.
- `@shelamkoff/carousel/styles.css` — required carousel styles.
- `@shelamkoff/carousel/package.json` — package metadata.

## License

MIT.
