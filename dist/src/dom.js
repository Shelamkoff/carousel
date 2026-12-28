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
  const role = element?.getAttribute?.('role')?.trim().toLowerCase()
  return role === 'slider' || role === 'spinbutton' || role === 'textbox'
    || role === 'searchbox' || role === 'combobox' || role === 'listbox'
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
