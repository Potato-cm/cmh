import chartLibrarySource from '../../assets/chart.umd.js?raw'

/** How one sandbox document reaches the vendored chart library. */
export interface ChartLibrary {
  /** Absolute URL the document fetches, or undefined when no URL can serve it. */
  readonly url?: string | undefined
  /** Origin that URL belongs to, which the document's `script-src` must admit. */
  readonly origin?: string | undefined
  /** Library source carried in the payload, which the document executes only when it draws a chart. */
  readonly source?: string | undefined
}

/**
 * Address the vendored chart library.
 *
 * The package-asset route publishes images and fonts only, so a `.js` asset is not servable today
 * and the payload carries the source instead: the document still executes it only when a fragment
 * names a chart. Switching to `{ url, origin }` is a manifest change here once that allowlist
 * admits scripts — the sandbox already fetches `payload.chartUrl` and admits `payload.origin`.
 * @returns where the document gets the library from.
 */
export function chartLibrary(): ChartLibrary {
  return { source: chartLibrarySource }
}
