/** Browser compatibility for AbortSignal static helpers used by DSH client packages. */

type AbortSignalConstructor = typeof AbortSignal

const abortReason = (signal: AbortSignal): unknown => ('reason' in signal ? signal.reason : undefined)

function abortError(): unknown {
  return typeof DOMException === 'function'
    ? new DOMException('Aborted', 'AbortError')
    : new Error('Aborted')
}

function anySignals(signals: readonly AbortSignal[]): AbortSignal {
  const controller = new AbortController()
  const listeners: Array<() => void> = []
  const cleanup = (): void => {
    for (const remove of listeners) remove()
    listeners.length = 0
  }

  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(abortReason(signal) ?? abortError())
      cleanup()
      return controller.signal
    }
  }

  for (const signal of signals) {
    const onAbort = (): void => {
      controller.abort(abortReason(signal) ?? abortError())
      cleanup()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    listeners.push(() => { signal.removeEventListener('abort', onAbort) })
  }
  return controller.signal
}

function timeoutSignal(delay: number): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(typeof DOMException === 'function'
      ? new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      : new Error('Timed out'))
  }, delay)
  controller.signal.addEventListener('abort', () => { clearTimeout(timer) }, { once: true })
  return controller.signal
}

const ctor = AbortSignal as AbortSignalConstructor & {
  any?: (signals: readonly AbortSignal[]) => AbortSignal
  timeout?: (delay: number) => AbortSignal
}

if (typeof ctor.any !== 'function') {
  Object.defineProperty(ctor, 'any', {
    configurable: true,
    value: (signals: Iterable<AbortSignal>): AbortSignal => anySignals([...signals]),
  })
}
if (typeof ctor.timeout !== 'function') {
  Object.defineProperty(ctor, 'timeout', {
    configurable: true,
    value: timeoutSignal,
  })
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function withResolvers<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept
    reject = refuse
  })
  return { promise, resolve, reject }
}

const promiseCtor = Promise as typeof Promise & {
  withResolvers?: <T>() => Deferred<T>
}

if (typeof promiseCtor.withResolvers !== 'function') {
  Object.defineProperty(promiseCtor, 'withResolvers', {
    configurable: true,
    value: withResolvers,
  })
}

type ArrayComparator<T> = (left: T, right: T) => number

const arrayPrototype = Array.prototype as { toSorted?: unknown }
if (typeof arrayPrototype.toSorted !== 'function') {
  Object.defineProperty(arrayPrototype, 'toSorted', {
    configurable: true,
    writable: true,
    value: function <T>(this: readonly T[], compareFn?: ArrayComparator<T>): T[] {
      return [...this].sort(compareFn)
    },
  })
}
