/**
 * Elements can originate in another same-origin window and keep that window's
 * prototype after adoption. Validate their native DOM brand across realms.
 * @param {unknown} value
 * @returns {value is HTMLElement}
 */
export function isHTMLElement(value) {
  if (typeof HTMLElement !== 'undefined' && value instanceof HTMLElement) return true
  if (!value || value.nodeType !== 1 || value.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false
  try {
    Element.prototype.getAttribute.call(value, '')
    return true
  } catch {
    return false
  }
}

/** Native controls and ARIA value widgets own their gestures inside a slide. */
export function isValueControl(element) {
  const tag = element?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element?.isContentEditable) return true
  if ((tag === 'VIDEO' || tag === 'AUDIO') && element.controls) return true
  const roles = element?.getAttribute?.('role')
  return typeof roles === 'string' && /(?:^|\s)(?:slider|spinbutton|textbox|searchbox|combobox|listbox|radio|radiogroup|tab|tablist)(?:\s|$)/i.test(roles)
}

const formControls = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'FIELDSET', 'OPTION', 'OPTGROUP'])

/**
 * A focused slotted control belongs to the rendered slide even when it is
 * not a DOM descendant. Inspect owned slots rather than relying on
 * target.assignedSlot, which is hidden for a closed shadow root.
 */
export function containsFocusTarget(root, target) {
  if (!root || !target) return false
  if (root.contains?.(target)) return true
  if (!root.getRootNode?.()?.host) return false
  for (const slot of root.querySelectorAll?.('slot') ?? []) {
    for (const assigned of slot.assignedElements?.({ flatten: true }) ?? []) {
      if (assigned === target || assigned.contains?.(target)) return true
    }
  }
  return false
}

/** Resolve focus from the owning tree, including slotted controls in ancestor trees. */
export function hasFocusWithin(root, ownerDocument) {
  for (let tree = root?.getRootNode?.(); tree; tree = tree.host?.getRootNode?.()) {
    if (containsFocusTarget(root, tree.activeElement)) return true
  }
  return containsFocusTarget(root, ownerDocument?.activeElement)
}

/** Inert copies must also stay outside form submission and constraint validation. */
export function disableCopyControl(element) {
  if (formControls.has(element.tagName)) element.disabled = true
}

/** Prefer atomic DOM moves. The fallback preserves focused controls where possible. */
export function moveElement(parent, node, before = null) {
  // The document only exposes the host for slides inside a shadow tree.
  // Check containment before descending into an embedded component.
  const active = node.getRootNode?.()?.activeElement ?? node.ownerDocument?.activeElement
  const restoreFocus = active && (node === active || node.contains?.(active))
  let focused = active
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement
  const selection = restoreFocus && typeof focused.selectionStart === 'number'
    ? { start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection,
        value: focused.value, type: focused.type } : null
  if (typeof parent.moveBefore === 'function' && node.parentNode
    && node.ownerDocument === parent.ownerDocument && node.isConnected === parent.isConnected) {
    parent.moveBefore(node, before)
  } else {
    parent.insertBefore(node, before)
  }
  if (!restoreFocus || !focused.isConnected) return
  const root = focused.getRootNode?.() ?? focused.ownerDocument
  if (root.activeElement !== focused && focused.ownerDocument.activeElement === focused.ownerDocument.body) {
    focused.focus({ preventScroll: true })
  }
  // Even atomic reparenting can reset text selection in native form controls.
  // Do not override content or focus deliberately changed by a DOM callback.
  if (selection && root.activeElement === focused && focused.value === selection.value
    && focused.type === selection.type && (focused.selectionStart !== selection.start
      || focused.selectionEnd !== selection.end || focused.selectionDirection !== selection.direction)) {
    focused.setSelectionRange(selection.start, selection.end, selection.direction)
  }
}

/** Older WebKit MediaQueryList instances predate EventTarget. */
export function listenMediaQuery(query, handler) {
  const legacy = typeof query.addEventListener !== 'function'
  const remove = legacy
    ? () => query.removeListener?.(handler)
    : () => query.removeEventListener?.('change', handler)
  try {
    if (legacy) query.addListener(handler)
    else query.addEventListener('change', handler)
  } catch (error) {
    remove()
    throw error
  }
  return remove
}

// Synthetic pointer streams may omit the buttons mask entirely. Only infer
// a missing release if a mouse press or pen contact reported the primary bit.
export function primaryButtonPressed(event) {
  return (event.pointerType === 'mouse' || event.pointerType === 'pen') && (event.buttons & 1) !== 0
}

// Playback can wait on several simultaneous pointers. Watch primary mouse or
// pen movement for a missed release, including a pen tip lifted with its barrel
// button still pressed.
export function createHeldPointers() {
  const held = new Map()
  function release(id) {
    held.get(id)?.()
    return held.delete(id)
  }
  return {
    get size() { return held.size },
    hold(event, view, onRelease) {
      const id = event.pointerId
      release(id)
      if (!primaryButtonPressed(event) || !view?.addEventListener) {
        held.set(id, null)
        return
      }
      const onMove = move => {
        if (move.pointerId === id && !(move.buttons & 1)) onRelease(move)
      }
      view.addEventListener('pointermove', onMove, true)
      held.set(id, () => view.removeEventListener('pointermove', onMove, true))
    },
    release,
    clear() {
      for (const id of held.keys()) release(id)
    },
  }
}

/** Restore focus only when a navigation rebuild retires the focused control,
 * preserving tracked redirects without overriding focus the host moved elsewhere. */
export function captureNavigationFocus(container, controls) {
  const document = container.ownerDocument ?? globalThis.document
  const root = container.getRootNode?.() ?? document
  const focused = root?.activeElement
  const index = controls.indexOf(focused)
  const previousDocumentFocus = document?.activeElement
  const owned = index >= 0 && document?.hasFocus?.() !== false
  const ancestors = []
  const roots = new Set()
  if (owned) {
    roots.add(root)
    // The owning root can lead back through closed shadow ancestors. A
    // sibling control can have the same retargeted document activeElement.
    for (let tree = root; tree?.host;) {
      tree = tree.host.getRootNode()
      if (tree?.host) ancestors.push({ root: tree, element: tree.activeElement })
      roots.add(tree)
    }
    roots.add(document)
  }
  let redirectedRoot = null, redirectedElement = null
  function rememberFocus(event) {
    const tree = event.currentTarget
    if (tree.activeElement && tree.activeElement === event.target) {
      redirectedRoot = tree
      redirectedElement = tree.activeElement
    }
  }
  return {
    index,
    edit(callback) {
      // Moving focus to a focusable ancestor host can preserve the entire
      // retargeted path. Watch actual focus only while retiring controls.
      try {
        for (const tree of roots) tree?.addEventListener?.('focusin', rememberFocus, true)
        callback()
      } finally {
        for (const tree of roots) tree?.removeEventListener?.('focusin', rememberFocus, true)
      }
    },
    retiredRedirectIndex(controls) {
      // A host can focus another navigation button from a blur callback.
      // If the enclosing DOM edit also retires that tracked button, restore
      // its destination instead of the predecessor's. External focus still
      // belongs to the host and is never mapped to a navigation button.
      return owned && redirectedElement?.isConnected === false
        ? controls.indexOf(redirectedElement) : -1
    },
    restore(replacement) {
      if (!owned || !replacement || document?.hasFocus?.() === false) return
      const active = root?.activeElement
      const documentFocus = document?.activeElement
      const redirected = redirectedRoot !== null && redirectedRoot.activeElement === redirectedElement
      if ((!active || active === focused || active === document?.body)
        && (!documentFocus || documentFocus === previousDocumentFocus || documentFocus === document?.body)
        && ancestors.every(({ root, element }) => !root.activeElement || root.activeElement === element)
        && !redirected) {
        replacement.focus({ preventScroll: true })
      }
    },
  }
}
