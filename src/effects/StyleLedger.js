// Shared ownership lets composable effects release the same property in any
// order without resurrecting the styles of an already removed effect.
const properties = new WeakMap()
const read = (element, name) => ({
  value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name),
})
// CSSOM returns an empty shorthand when only some of its longhands
// are declared (or their priorities differ). Preserve that partial baseline
// instead of treating it as an absent property during cleanup.
const shorthandParts = new WeakMap()
function baseline(element, name, current) {
  if (current.value || name.startsWith('--') || !element.style.length || !element.ownerDocument) return current
  const document = element.ownerDocument
  let cache = shorthandParts.get(document)
  if (!cache) { cache = new Map(); shorthandParts.set(document, cache) }
  let names = cache.get(name)
  if (!names) {
    const probe = document.createElement('span').style
    probe.setProperty(name, 'initial')
    names = Array.from(probe)
    if (names.length) cache.set(name, names)
  }
  if (names.length <= 1) return current
  const parts = names.map(name => [name, read(element, name)]).filter(([, value]) => value.value)
  return parts.length ? { ...current, parts } : current
}
const equal = (a, b) => b !== null && a.value === b.value && a.priority === b.priority
  && (a.parts?.length ?? 0) === (b.parts?.length ?? 0)
  && (!a.parts || a.parts.every(([name, value], i) => name === b.parts[i][0] && equal(value, b.parts[i][1])))
function write(element, name, value) {
  if (value.parts) {
    element.style.removeProperty(name)
    for (const [part, original] of value.parts) write(element, part, original)
  } else if (value.value) element.style.setProperty(name, value.value, value.priority)
  else element.style.removeProperty(name)
}

export class StyleLedger {
  #owned = new Map()

  set(element, name, value) {
    let map = properties.get(element)
    if (!map) { map = new Map(); properties.set(element, map) }
    let entry = map.get(name)
    const current = baseline(element, name, read(element, name))
    if (!entry) {
      entry = { initial: current, applied: current, owners: new Map(), topOwner: null }
      map.set(name, entry)
    } else if (!equal(current, entry.applied)) {
      // Application writes made while an effect is active become the new
      // baseline. Teardown must never overwrite a newer application style.
      entry.initial = current
    }
    if (!this.#owned.has(element)) this.#owned.set(element, new Set())
    this.#owned.get(element).add(name)
    // Existing owners keep their insertion priority when rendering again.
    // Cache the last owner so every frame avoids copying the owner map.
    if (!entry.owners.has(this)) entry.topOwner = this
    entry.owners.set(this, { value: value ?? '', priority: '' })
    const last = entry.owners.get(entry.topOwner)
    if (!equal(current, last)) write(element, name, last)
    entry.applied = baseline(element, name, read(element, name))
  }

  release(element, name) {
    const owned = this.#owned.get(element)
    if (!owned?.delete(name)) return
    if (!owned.size) this.#owned.delete(element)
    const map = properties.get(element)
    const entry = map?.get(name)
    if (!entry || !entry.owners.delete(this)) return
    if (entry.topOwner === this) {
      entry.topOwner = null
      for (const owner of entry.owners.keys()) entry.topOwner = owner
    }
    const current = baseline(element, name, read(element, name))
    if (equal(current, entry.applied)) {
      const next = entry.owners.get(entry.topOwner) ?? entry.initial
      if (!equal(current, next)) write(element, name, next)
      entry.applied = baseline(element, name, read(element, name))
    } else {
      // The application owns the current value until another effect frame
      // actually writes. Later teardown-only operations must leave it alone.
      entry.initial = current
      entry.applied = null
    }
    if (!entry.owners.size) map.delete(name)
    if (!map.size) properties.delete(element)
  }

  clear() {
    for (const [element, names] of [...this.#owned]) {
      for (const name of [...names]) this.release(element, name)
    }
  }
}
