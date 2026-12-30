import { disableCopyControl } from './dom.js'
import { capturePictureSelection } from './pictureSnapshot.js'

let sequence = 0
let namespace

// Independent module copies can create snapshots before either host joins
// its final DOM tree. Give each module an opaque, collision-resistant prefix
// without writing to the document or any global registry.
function snapshotNamespace() {
  if (namespace !== undefined) return namespace
  const words = new Uint32Array(4)
  try {
    if (!globalThis.crypto?.getRandomValues) throw new Error('random source unavailable')
    globalThis.crypto.getRandomValues(words)
  } catch {
    // Partial DOM environments may not expose native random values.
    for (let index = 0; index < words.length; index++) words[index] = Math.random() * 0x100000000
  }
  namespace = Array.from(words, word => word.toString(16).padStart(8, '0')).join('')
  return namespace
}

function hasLocalId(tree, id) {
  if (tree.getElementById) return !!tree.getElementById(id)
  // A detached container can itself be the root of its element tree.
  return tree.id === id || !!tree.querySelector?.(`#${id}`)
}
const html = 'http://www.w3.org/1999/xhtml'
const references = new Set(['for', 'headers', 'list', 'aria-labelledby', 'aria-describedby',
  'aria-controls', 'aria-owns', 'aria-flowto', 'aria-activedescendant', 'aria-details', 'aria-errormessage'])
const embedded = new Set(['iframe', 'object', 'embed', 'script', 'fencedframe', 'portal', 'style', 'link', 'meta', 'base'])
const replaced = new Set(['iframe', 'object', 'embed', 'fencedframe', 'portal'])
const media = new Set(['video', 'audio'])

/**
 * Copy presentation without constructing another application instance.
 * Creating native elements explicitly also avoids customized built-in upgrades,
 * including elements whose `is` attribute was removed from the original.
 */
export function createDecorativeSnapshot(source, current = () => true) {
  const document = source.ownerDocument ?? globalThis.document
  const tree = source.getRootNode?.() ?? document
  const prefix = `carousel-copy-${snapshotNamespace()}-${++sequence}-`
  const ids = new Map()
  const nodes = []
  const scrolling = []
  const pictures = new WeakMap()

  const create = original => {
    if (original.nodeType !== 1) return original.cloneNode(false)
    const name = original.localName
    if (original.namespaceURI === html && name === 'picture') {
      const selection = capturePictureSelection(original)
      if (selection) pictures.set(original, selection)
    }
    const picture = pictures.get(original.parentElement)
    const pictureSource = picture && name === 'source'
    const pictureImage = picture && original === picture.image
    const custom = original.namespaceURI === html && name.includes('-')
    const placeholder = embedded.has(name) || custom
    const copy = placeholder ? document.createElement('span')
      : original.namespaceURI === html ? document.createElement(name)
        : document.createElementNS(original.namespaceURI, name)
    for (const { name: attribute, value, namespaceURI } of original.attributes) {
      if (/^on/i.test(attribute) || ['name', 'form', 'autofocus', 'is'].includes(attribute)) continue
      if (media.has(name) && ['src', 'autoplay', 'preload'].includes(attribute)) continue
      if (placeholder && ['src', 'srcdoc', 'data', 'type'].includes(attribute)) continue
      if (pictureSource && (attribute === 'srcset' || attribute === 'sizes'
          || original === picture.source && attribute === 'media')) continue
      if (pictureImage && ['src', 'srcset', 'sizes'].includes(attribute)) continue
      if (namespaceURI) copy.setAttributeNS(namespaceURI, attribute, value)
      else copy.setAttribute(attribute, value)
    }
    if (pictureSource && original === picture.source) {
      // Keep the selected source's width/height and type. Other sources retain
      // their inert DOM elements but cannot select another responsive resource.
      if (picture.sizes !== null) copy.sizes = picture.sizes
      copy.srcset = picture.srcset
    } else if (pictureImage) {
      if (!picture.source && picture.hasDescriptor) {
        if (picture.sizes !== null) copy.sizes = picture.sizes
        copy.srcset = picture.srcset
      }
      copy.src = picture.url
    }
    if (placeholder) {
      // Tag selectors no longer match a plain span. Preserve the host's computed
      // presentation and dimensions; private shadow trees/embedded pixels are
      // deliberately not recreated and no embedded document is inspected.
      const style = document.defaultView?.getComputedStyle(original)
      if (style) for (const property of style) copy.style.setProperty(property, style.getPropertyValue(property))
      // Replaced inline elements accept width/height; ordinary inline spans do
      // not. Keep their box instead of collapsing to an empty text line.
      if (replaced.has(name) && style?.display === 'inline') copy.style.display = 'inline-block'
      copy.dataset.carouselSnapshot = custom ? 'custom-element' : 'embedded'
    }
    if (media.has(name)) copy.preload = 'none'
    if (copy.hasAttribute('contenteditable')) copy.setAttribute('contenteditable', 'false')
    disableCopyControl(copy)
    if (copy.id) {
      const previous = copy.id
      let id = `${prefix}${nodes.length}`
      while (document.getElementById(id) || tree !== document && hasLocalId(tree, id)) id += '-copy'
      copy.id = id
      if (!ids.has(previous)) ids.set(previous, id)
    }
    nodes.push([original, copy])
    return copy
  }

  const element = create(source)
  for (let index = 0; index < nodes.length; index++) {
    if (!current()) return null
    const [original, copy] = nodes[index]
    if (embedded.has(original.localName)) continue
    for (const child of original.childNodes) {
      // Source/track nodes could load media independently even after src was
      // removed from their parent; never attach them to a decorative player.
      if (media.has(original.localName) && ['source', 'track'].includes(child.localName)) continue
      copy.appendChild(create(child))
      if (!current()) return null
    }
  }

  for (const [original, copy] of nodes) {
    if (!current()) return null
    if (copy.tagName === 'INPUT') {
      if (original.type !== 'file') copy.value = original.value
      copy.checked = original.checked
      copy.indeterminate = original.indeterminate
    } else if (copy.tagName === 'TEXTAREA') copy.value = original.value
    else if (copy.tagName === 'OPTION') copy.selected = original.selected
    else if (copy.tagName === 'SELECT') copy.selectedIndex = original.selectedIndex
    else if (copy.tagName === 'CANVAS' && original.width > 0 && original.height > 0) {
      // drawImage can copy even a tainted canvas without reading its pixels.
      try { copy.getContext('2d')?.drawImage(original, 0, 0) } catch { /* unavailable drawing buffer */ }
    } else if (copy.tagName === 'IMG' && original.currentSrc
        && pictures.get(original.parentElement)?.image !== original) {
      copy.src = original.currentSrc
      copy.removeAttribute('srcset')
      copy.removeAttribute('sizes')
    }
    if (original === source || original.scrollLeft || original.scrollTop) {
      scrolling.push([copy, original.scrollLeft, original.scrollTop])
    }
    for (const { name, value, namespaceURI } of [...copy.attributes]) {
      if (references.has(name)) {
        const mapped = value.trim().split(/\s+/).map(id => ids.get(id)).filter(Boolean).join(' ')
        if (mapped) copy.setAttribute(name, mapped)
        else copy.removeAttribute(name)
      } else {
        const fragment = (name === 'href' || name === 'xlink:href') && value.startsWith('#')
          ? ids.get(value.slice(1)) : null
        const rewritten = fragment ? `#${fragment}` : value.replace(/url\(\s*(['"]?)#([^'"\)\s]+)\1\s*\)/g,
          (match, quote, id) => ids.has(id) ? `url(#${ids.get(id)})` : match)
        if (rewritten !== value) {
          if (namespaceURI) copy.setAttributeNS(namespaceURI, name, rewritten)
          else copy.setAttribute(name, rewritten)
        }
      }
    }
  }
  element.setAttribute('aria-hidden', 'true')
  element.inert = true
  return {
    element,
    restoreScroll(root = element) {
      for (const [node, left, top] of scrolling) {
        const target = node === element ? root : node
        // A decorative snapshot is a captured frame, even when author CSS
        // requests smooth scrolling. Restore both axes in one instant operation.
        if (typeof target.scrollTo === 'function') target.scrollTo({ left, top, behavior: 'instant' })
        else {
          target.scrollLeft = left
          target.scrollTop = top
        }
      }
    },
  }
}
