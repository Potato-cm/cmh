import chartSource from './vendor/chart.umd.js?raw'

/** Chart.js is injected only when the fragment actually asks for a canvas chart. */
export function chartSourceFor(code: string): string | undefined {
  return /<canvas\b|new\s+Chart\s*\(/i.test(code) ? chartSource : undefined
}
