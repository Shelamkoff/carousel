// Keep the CSS asset address when a dev server prebundles the JS entry.
import stylesheet from '../styles/carousel.css?url'

export * from './index.js'
export const carouselStylesUrl = new URL(stylesheet, import.meta.url).href
