const space = /[\t\n\f\r ]/
const density = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?x$/

/**
 * Recognize ordinary HTML srcset candidates without splitting commas inside
 * a URL (notably data URLs). Preserve the native fallback for malformed,
 * mixed descriptor or otherwise ambiguous candidate sets.
 */
function candidates(element) {
  const input = element.getAttribute('srcset') ?? ''
  const result = []
  const seen = new Set()
  let position = 0
  while (position < input.length) {
    while (position < input.length && (space.test(input[position]) || input[position] === ',')) position++
    if (position === input.length) break
    const start = position
    while (position < input.length && !space.test(input[position])) position++
    let url = input.slice(start, position)
    let descriptor = ''
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '')
    } else {
      const first = position
      while (position < input.length && input[position] !== ',') position++
      descriptor = input.slice(first, position).trim()
      position++
    }
    const kind = /^\d+w$/.test(descriptor) ? 'w'
      : !descriptor || density.test(descriptor) ? 'x' : null
    const value = descriptor ? Number(descriptor.slice(0, -1)) : 1
    if (!kind || !Number.isFinite(value) || value <= 0 || seen.has(value)
      || result.length > 0 && result[0].kind !== kind) return null
    try { url = new URL(url, element.baseURI).href } catch { return null }
    seen.add(value)
    result.push({ url, kind, value, descriptor })
  }
  return result
}

/** Capture one identifiable decoded native picture choice before cloning it. */
export function capturePictureSelection(picture) {
  const children = [...picture.children]
  const images = children.filter(node => node.localName === 'img')
  if (images.length !== 1) return null
  const [image] = images
  const url = image.currentSrc
  if (!url || !image.complete || !image.naturalWidth) return null
  const matches = []
  for (const source of children) {
    if (source === image) break
    if (source.localName !== 'source') continue
    const media = source.getAttribute('media')
    if (media && !picture.ownerDocument.defaultView?.matchMedia(media).matches) continue
    const parsed = candidates(source)
    if (!parsed) return null
    for (const candidate of parsed) if (candidate.url === url) matches.push({ ...candidate, source })
  }
  const parsed = candidates(image)
  if (!parsed) return null
  // src is the implicit 1x candidate only when there are no width descriptors
  // and no explicit/implicit 1x srcset candidate.
  const src = image.getAttribute('src')
  if (src && !parsed.some(candidate => candidate.kind === 'w' || candidate.value === 1)) {
    try {
      parsed.push({ url: new URL(src, image.baseURI).href, kind: 'x', value: 1, descriptor: '' })
    } catch { return null }
  }
  for (const candidate of parsed) if (candidate.url === url) matches.push({ ...candidate, source: null })

  // A URL may appear in multiple sources or at multiple densities. currentSrc
  // alone cannot establish which art-direction hints and density are active.
  if (matches.length !== 1) return null
  const selected = matches[0]
  return { image, source: selected.source, url,
    srcset: selected.descriptor ? url + ' ' + selected.descriptor : url,
    // A valid w descriptor gives the physical resource width; the native
    // density-corrected naturalWidth captures its effective source size.
    sizes: selected.kind === 'w' ? image.naturalWidth + 'px' : null,
    hasDescriptor: !!selected.descriptor }
}
