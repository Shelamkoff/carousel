import type { CarouselPlugin } from '../types.js'

export function createDots(options?: {
  clickable?: boolean
  /** Accessible name prefix for page buttons. Defaults to "Go to page". */
  pageLabel?: string
}): CarouselPlugin
