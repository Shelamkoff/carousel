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
  return typeof roles === 'string' && /(?:^|\s)(?:slider|spinbutton|textbox|searchbox|combobox|listbox)(?:\s|$)/i.test(roles)
}

const formControls = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'FIELDSET', 'OPTION', 'OPTGROUP'])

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
// a missing release if the initiating mouse event reported the primary bit.
export function primaryMousePressed(event) {
  return event.pointerType === 'mouse' && (event.buttons & 1) !== 0
}

// Playback can wait on several simultaneous pointers. Watch movement only
// during a mouse press, in case the button is released outside the window.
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
      if (!primaryMousePressed(event) || !view?.addEventListener) {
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

/** Restore focus to a regenerated navigation control only if removing its
 * predecessor actually dropped focus, rather than a host callback moving it. */
export function captureNavigationFocus(container, controls) {
  const document = container.ownerDocument ?? globalThis.document
  const root = container.getRootNode?.() ?? document
  const focused = root?.activeElement
  const index = controls.indexOf(focused)
  const previousDocumentFocus = document?.activeElement
  return {
    index,
    restore(replacement) {
      if (index < 0 || !replacement) return
      const active = root?.activeElement
      const documentFocus = document?.activeElement
      if ((!active || active === focused || active === document?.body)
        && (!documentFocus || documentFocus === previousDocumentFocus || documentFocus === document?.body)) {
        replacement.focus({ preventScroll: true })
      }
    },
  }
}
