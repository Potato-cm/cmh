import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UserConfig } from 'tsdown'
import { clientBundle } from '../../client/tsdown.client.ts'

const base = clientBundle(import.meta.dirname, ['lib/types/index.js'], { hostPhase: true })
const chartRawId = '\0dsh-chart-js-raw'
// The same file the module server publishes as a package asset: documents fetch it when the page has
// an origin, and this copy is only the fallback for documents that cannot.
const chartSource = readFileSync(join(import.meta.dirname, 'assets/chart.umd.js'), 'utf8')

const chartRawPlugin = {
  name: 'dsh-chart-js-raw',
  resolveId(id: string) {
    return /chart\.umd\.js\?raw$/.test(id) ? chartRawId : null
  },
  load(id: string) {
    return id === chartRawId ? `export default ${JSON.stringify(chartSource)}` : null
  },
}

export default (env: Parameters<typeof base>[0]): UserConfig[] => base(env).map(config => ({
  ...config,
  plugins: [...(config.plugins ?? []), chartRawPlugin],
}))
