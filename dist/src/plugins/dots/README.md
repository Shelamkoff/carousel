# Carousel: Dots

```js
import { createDots } from '@shelamkoff/carousel'
const plugin = createDots({ clickable: true })
```

Use `createDots({ pageLabel: 'Page' })` for button names such as `Page 2`. The prefix defaults to `Go to page`. The button gets its name before it receives focus, including after a resize.

Builds page-oriented pagination from `slidesPerView` and `slidesPerScroll`, marks the active item with `aria-current="page"`, and rebuilds on responsive layout changes. `clickable` defaults to `true`; `false` produces non-focusable indicator elements rather than inert buttons.
