# Carousel: Swipe

```js
import { createSwipe } from '@shelamkoff/carousel'
const plugin = createSwipe({ threshold: 50, resistance: 0.3, mouse: false })
```

Provides position-first pointer dragging, direction detection, edge resistance, snap-back, and page-aware navigation. Touch/pen input is enabled by default; mouse dragging requires `mouse: true`, and secondary touch pointers do not steal an active swipe. Window listeners are owned by an `AbortController` and released on plugin destroy. `threshold` is non-negative, `resistance` is `0..1`, and `mouse` must be boolean.

Dragging follows the resolved `orientation`. Horizontal galleries allow native vertical touch scrolling; vertical galleries allow native horizontal scrolling. Both retain pinch zoom. Editors, carousel controls and nested carousels keep their own pointer gestures. Changing orientation or geometry cancels an active drag before using the new axis. Under positive axis-aligned CSS scaling, the track uses untransformed layout pixels so it follows the pointer visually. Gesture thresholds and direction detection remain in client pixels.

The temporary inline `touch-action` declaration retains the author's existing inline priority. Removing the plugin restores the previous declaration only while the swipe plugin still owns it; a more recent application write is preserved. If a later orientation or size update reapplies the gesture policy, that application declaration becomes the restoration baseline.
