// A stale disposer can outlive the bus. Capture only a detachable handle,
// leaving active emit snapshots free to finish invoking their handlers.
function disposer(handle) {
  return () => handle.remove?.()
}

// A host can replace console methods with asynchronous loggers. Their
// failures must not be sent back through the same logger.
function observeLog(result) {
  if (result !== undefined) observeResult(result)
}

function reportError(event, error, async) {
  try {
    const kind = async ? 'async handler' : 'handler'
    observeLog(console.error(`[EventBus] Error in ${kind} for "${event}":`, error))
  } catch {
    // Reporting failures must not interrupt dispatch or reject the catch handler.
  }
}

// A never-settling result must not own the bus or the dispatch snapshot.
function rejectionReporter(event) {
  return error => reportError(event, error, true)
}

function observeResult(result, event) {
  if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return
  // Native promises can override then on the instance or its prototype.
  // Skip ordinary results without invoking a getter on a Promise subclass.
  let declared = false
  try { declared = 'then' in result } catch { /* Proxy membership can be unavailable. */ }
  let dynamicThen
  if (!declared) {
    // A Proxy may supply a method dynamically through its get trap.
    dynamicThen = result.then
    if (typeof dynamicThen !== 'function') return
  }
  const report = event === undefined ? () => {} : rejectionReporter(event)
  try {
    // The intrinsic recognizes native promises across realms. Forwarding
    // their fulfillment into a resolver would inspect the value again.
    Reflect.apply(Promise.prototype.then, result, [() => {}, report])
  } catch {
    // A custom thenable still needs full resolution, including adoption of
    // nested promises. Reuse its original then without reading it twice.
    const then = dynamicThen ?? result.then
    if (typeof then !== 'function') return
    Promise.resolve({
      then(resolve, reject) {
        Reflect.apply(then, result, [resolve, reject])
      },
    }).then(() => {}, report)
  }
}

export class EventBus {
  /**
   * @type {Map<string, {
   *   ordered: Map<Function | symbol, { handler: Function, once: boolean, fired: boolean, handle: { remove: Function | null } }>,
   *   onceKeys?: Map<Function, Set<symbol>>
   * }>}
   */
  #listeners = new Map()

  /** @type {boolean} */
  #debug

  /**
   * @param {object} [options]
   * @param {boolean} [options.debug=false]
   */
  constructor({ debug = false } = {}) {
    if (typeof debug !== 'boolean') throw new TypeError('debug must be a boolean')
    this.#debug = debug
  }

  /** @returns {() => void} */
  on(event, handler) {
    this.#assertEventName(event)
    this.#assertHandler(handler)
    return this.#subscribe(event, handler, handler, false)
  }

  off(event, handler) {
    this.#assertEventName(event)
    this.#assertHandler(handler)
    const listeners = this.#listeners.get(event)
    if (!listeners) return

    const regular = listeners.ordered.get(handler)
    if (regular) this.#remove(event, handler, regular)
    const keys = listeners.onceKeys?.get(handler)
    if (!keys) return
    for (const key of keys) this.#remove(event, key, listeners.ordered.get(key))
  }

  /** @returns {() => void} */
  once(event, handler) {
    this.#assertEventName(event)
    this.#assertHandler(handler)
    return this.#subscribe(event, Symbol(), handler, true)
  }

  emit(event, ...args) {
    this.#assertEventName(event)
    // A custom debug logger can change subscriptions or emit recursively.
    const listeners = this.#listeners.get(event)
    const snapshot = listeners && [...listeners.ordered]
    if (this.#debug) {
      try {
        observeLog(console.log(`[EventBus] emit: ${event}`, ...args))
      } catch {
        // A failing debug logger must not prevent dispatch.
      }
    }

    if (!snapshot) return
    for (const [key, subscription] of snapshot) {
      if (subscription.once) {
        if (subscription.fired) continue
        subscription.fired = true
        this.#remove(event, key, subscription)
      }

      try {
        // Copy to a local so callbacks have the same undefined receiver as before.
        const handler = subscription.handler
        const result = handler(...args)
        if (result !== undefined) observeResult(result, event)
      } catch (error) {
        reportError(event, error, false)
      }
    }
  }

  clear(event) {
    if (event !== undefined) {
      this.#assertEventName(event)
      this.#clearEvent(event)
    } else {
      for (const name of this.#listeners.keys()) this.#clearEvent(name)
    }
  }

  #clearEvent(event) {
    const listeners = this.#listeners.get(event)
    if (!listeners) return
    for (const { handle } of listeners.ordered.values()) handle.remove = null
    this.#listeners.delete(event)
  }

  has(event) {
    this.#assertEventName(event)
    return this.#listeners.has(event)
  }

  #subscribe(event, key, handler, once) {
    let listeners = this.#listeners.get(event)
    if (!listeners) {
      listeners = { ordered: new Map() }
      this.#listeners.set(event, listeners)
    }

    // Repeated on(event, sameHandler) shares one registration. once() is independent.
    let subscription = listeners.ordered.get(key)
    if (!subscription) {
      const handle = { remove: () => this.#remove(event, key, subscription) }
      subscription = { handler, once, fired: false, handle }
      listeners.ordered.set(key, subscription)
      // Preserve emit order while keeping off proportional to this handler's registrations.
      if (once) {
        const index = listeners.onceKeys ??= new Map()
        if (!index.has(handler)) index.set(handler, new Set())
        index.get(handler).add(key)
      }
    }

    // Only the captured registration may be removed by this disposer.
    return disposer(subscription.handle)
  }

  #remove(event, key, subscription) {
    const listeners = this.#listeners.get(event)
    if (!listeners || listeners.ordered.get(key) !== subscription) return

    subscription.handle.remove = null
    listeners.ordered.delete(key)
    if (subscription.once) {
      const keys = listeners.onceKeys.get(subscription.handler)
      keys.delete(key)
      if (keys.size === 0) listeners.onceKeys.delete(subscription.handler)
    }
    if (listeners.ordered.size === 0) this.#listeners.delete(event)
  }

  #assertEventName(event) {
    if (typeof event !== 'string' || event.length === 0) {
      throw new TypeError('Event name must be a non-empty string')
    }
  }

  #assertHandler(handler) {
    if (typeof handler !== 'function') {
      throw new TypeError(`Handler must be a function, got ${typeof handler}`)
    }
  }
}
