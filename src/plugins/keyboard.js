import { isValueControl } from '../dom.js'

/**
 * Keyboard plugin — arrow key navigation.
 *
 * @param {object} [options]
 * @param {'document' | 'container'} [options.scope='container'] — event listener scope
 * @returns {import('../types').CarouselPlugin}
 */
export function createKeyboard(options = {}) {
  let ctx = null
  let handler = null
  let target = null
  let ownerDocument = null
  let previousTabindex = null
  let pathRoot = null
  const localPaths = new WeakMap()
  const rememberPath = event => localPaths.set(event, event.composedPath())

  const scope = options.scope ?? 'container'
  if (scope !== 'container' && scope !== 'document') {
    throw new TypeError('Carousel keyboard scope must be "container" or "document"')
  }

  return {
    name: 'keyboard',

    install(context) {
      ctx = context
      ownerDocument = context.getRoot()?.ownerDocument ?? globalThis.document

      handler = /** @param {KeyboardEvent} e */ (e) => {
        // Let nested widgets and browser/application shortcuts own their keys.
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.keyCode === 229) return
        const root = context.getRoot()
        let path = localPaths.get(e) ?? e.composedPath?.() ?? []
        if (scope === 'document') {
          const tree = root?.getRootNode?.()
          const focused = tree?.activeElement ?? ownerDocument.activeElement
          if (focused && focused !== ownerDocument.body && root) {
            // Slotted light-DOM controls are rendered inside the carousel,
            // but are not DOM descendants of its shadow-tree root.
            const boundary = path.indexOf(root)
            if (!root.contains(focused) && !(boundary >= 0 && path.slice(0, boundary).includes(focused))) return
            // A closed ancestor can hide the entire carousel from the
            // document's event path, including any nested open shadow roots.
            if (tree?.host && !path.includes(root)) {
              let origin = focused
              while (origin.shadowRoot?.activeElement) origin = origin.shadowRoot.activeElement
              path = []
              for (let node = origin; node; node = node.parentElement ?? node.getRootNode()?.host) {
                path.push(node)
                if (node === root) break
              }
            }
          }
        }

        for (const node of path.length ? path : [e.target]) {
          const element = /** @type {HTMLElement} */ (node)
          if (isValueControl(element)) return
          if (node === root) break
          // A nested carousel owns its keys even when its orthogonal axis
          // leaves a particular arrow key available for native page scrolling.
          if (element?.classList?.contains?.('carousel')) return
        }

        const vertical = context.options?.orientation === 'vertical'
        if (e.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) {
          e.preventDefault()
          context.prev()
        } else if (e.key === (vertical ? 'ArrowDown' : 'ArrowRight')) {
          e.preventDefault()
          context.next()
        } else if (e.key === 'Home') {
          e.preventDefault()
          context.goTo(0)
        } else if (e.key === 'End') {
          e.preventDefault()
          context.goTo(context.getSlideCount() - 1)
        }
      }

      if (scope === 'container') {
        target = context.getRoot()
        if (target) {
          previousTabindex = target.getAttribute('tabindex')
          target.setAttribute('tabindex', '0')
        }
      } else {
        target = ownerDocument
        const root = context.getRoot()
        if (root?.getRootNode?.().host) {
          // Read the path while the closed tree is still visible. The
          // document listener retains final say after normal propagation.
          pathRoot = root
          pathRoot.addEventListener('keydown', rememberPath, true)
        }
      }

      target?.addEventListener('keydown', handler)
    },

    destroy() {
      pathRoot?.removeEventListener('keydown', rememberPath, true)
      pathRoot = null
      if (target && handler) {
        target.removeEventListener('keydown', handler)
      }
      if (scope === 'container' && target?.getAttribute('tabindex') === '0') {
        if (previousTabindex === null) target.removeAttribute('tabindex')
        else target.setAttribute('tabindex', previousTabindex)
      }
      previousTabindex = null
      target = null
      handler = null
      ownerDocument = null
      ctx = null
    },
  }
}
