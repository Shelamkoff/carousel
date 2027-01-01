// Shared ownership lets composable effects release the same property in any
// order without resurrecting the styles of an already removed effect.
const properties = new WeakMap()
const read = (element, name) => ({
  value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name),
})

// Discover physical declaration names using the owner document's CSS parser.
// Cache recognized property names, never arbitrary unsupported input.
const cssParsers = new WeakMap()
function parseProperty(element, name) {
  if (name.startsWith('--') || !element.ownerDocument) return null
  const document = element.ownerDocument
  let parser = cssParsers.get(document)
  if (!parser) {
    parser = { probe: document.createElement('span').style, cache: new Map() }
    cssParsers.set(document, parser)
  }
  let parsed = parser.cache.get(name)
  if (!parsed) {
    parser.probe.cssText = ''
    parser.probe.setProperty(name, 'initial')
    parsed = { probe: parser.probe, names: Array.from(parser.probe) }
    if (parsed.names.length) parser.cache.set(name, parsed)
  }
  return parsed
}

// Shorthand declarations have to share ownership with their longhands.
// Pending substitutions (e.g. margin: var(--gap)) are represented as a
// shorthand by CSSOM, without independently readable longhand values.
// Keep their native shorthand path rather than expanding into empty values.
function declarations(element, name, value) {
  const parser = parseProperty(element, name)
  if (!parser || parser.names.length <= 1) return [[parser?.names[0] ?? name, value]]
  const { names, probe } = parser
  const present = new Set(Array.from(element.style))
  if (names.some(part => present.has(part) && !read(element, part).value)) return [[name, value]]
  if (!value) return [[name, '']]
  probe.cssText = ''
  probe.setProperty(name, value)
  if (!probe.length) return null // CSSOM ignores invalid shorthand values.
  const parts = Array.from(probe, part => [part, probe.getPropertyValue(part)])
  return parts.every(([, value]) => value) ? parts : [[name, value]]
}

// CSSOM returns an empty shorthand when only some of its longhands are
// declared. Preserve serializable partial baselines on the native fallback.
function currentValue(element, name) {
  const current = read(element, name)
  if (current.value || !element.style.length) return current
  const parser = parseProperty(element, name)
  if (!parser || parser.names.length <= 1) return current
  const parts = parser.names.map(name => [name, read(element, name)]).filter(([, value]) => value.value)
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

function applyProperty(element, name, entry, next, current) {
  if (equal(current, next)) { entry.applied = current; return }
  // An acquired CSSOM-expanded longhand already has its canonical value.
  // Mark the write before invoking native style callbacks, so reentrant
  // teardown can recognize and release the just-applied claim.
  entry.applied = next
  write(element, name, next)
  if (entry.applied === next) entry.applied = currentValue(element, name)
}

function setProperty(element, name, value, owner) {
  let map = properties.get(element)
  if (!map) { map = new Map(); properties.set(element, map) }
  let entry = map.get(name)
  const current = currentValue(element, name)
  if (!entry) {
    entry = { initial: current, applied: current, owners: new Map(), topOwner: null }
    map.set(name, entry)
  } else if (!equal(current, entry.applied)) {
    // Application writes made while an effect is active become the new
    // baseline. Teardown must never overwrite a newer application style.
    entry.initial = current
  }
  // Existing owners keep their insertion priority when rendering again.
  if (!entry.owners.has(owner)) entry.topOwner = owner
  entry.owners.set(owner, { value, priority: '' })
  const last = entry.owners.get(entry.topOwner)
  applyProperty(element, name, entry, last, current)
}

function releaseProperty(element, name, owner) {
  const map = properties.get(element)
  const entry = map?.get(name)
  if (!entry || !entry.owners.delete(owner)) return
  if (entry.topOwner === owner) {
    entry.topOwner = null
    for (const owner of entry.owners.keys()) entry.topOwner = owner
  }
  const current = currentValue(element, name)
  if (equal(current, entry.applied)) {
    const next = entry.owners.get(entry.topOwner) ?? entry.initial
    applyProperty(element, name, entry, next, current)
  } else {
    // Another application write owns the current value until another effect
    // frame actually writes. Teardown-only operations must leave it alone.
    entry.initial = current
    entry.applied = null
  }
  if (!entry.owners.size) map.delete(name)
  if (!map.size) properties.delete(element)
}

export class StyleLedger {
  #owned = new Map()

  set(element, name, value) {
    let requests = this.#owned.get(element)
    let claim = requests?.get(name)
    // Keep an acquired native shorthand intact across later value changes;
    // switching representations could lose a pending-substitution baseline.
    const parts = claim?.native ? [[name, value ?? '']] : declarations(element, name, value ?? '')
    if (!parts) return
    if (!requests) { requests = new Map(); this.#owned.set(element, requests) }
    // A requested property is an independent claim even if this effect also
    // styles one of its longhands. Releasing either must not retire the other.
    if (!claim) { claim = { names: new Set(), version: 0, native: false }; requests.set(name, claim) }
    claim.native ||= parts.length === 1 && parts[0][0] === name
      && (parseProperty(element, name)?.names.length ?? 0) > 1
    const version = ++claim.version
    const live = () => requests.get(name) === claim && claim.version === version
    const names = parts.length === claim.names.size && parts.every(([part]) => claim.names.has(part))
      ? claim.names : new Set(parts.map(([part]) => part))
    // Native writes can synchronously re-enter through style attribute callbacks.
    // Publish ownership before writing, and stop if a nested call supersedes it.
    for (const part of names) claim.names.add(part)
    for (const part of claim.names) {
      if (!names.has(part)) {
        claim.names.delete(part)
        releaseProperty(element, part, claim)
        if (!live()) return
      }
    }
    for (const [part, value] of parts) {
      setProperty(element, part, value, claim)
      if (!live()) return
    }
  }

  release(element, name) {
    const requests = this.#owned.get(element)
    const claim = requests?.get(name)
    if (!claim) return
    requests.delete(name)
    if (!requests.size) this.#owned.delete(element)
    for (const part of claim.names) releaseProperty(element, part, claim)
  }

  clear() {
    for (const [element, requests] of [...this.#owned]) {
      for (const name of [...requests.keys()]) this.release(element, name)
    }
  }
}
