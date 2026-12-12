import { describe, expect, it } from 'vitest'
import { buildSandboxHtml } from '../src/client/sandbox.ts'

const base = {
  code: '<svg role="img"><title>Example</title></svg>',
  title: 'Example',
  maxHeight: 640,
  theme: 'light' as const,
  palette: { '--color-text-primary': 'rgb(0, 0, 0)', '--dsw-alias-label-primary': 'rgb(0, 0, 0)' },
  streaming: false,
}

describe('widget sandbox document', () => {
  it('uses the fixed CSP and omits Chart.js when not requested', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("connect-src 'none'")
    expect(html).not.toContain('Chart.js v4')
    expect(html).not.toContain('<script src=')
  })

  it('injects the resolved host palette as custom properties', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain('--color-text-primary:rgb(0, 0, 0)')
    expect(html).toContain('--dsw-alias-label-primary:rgb(0, 0, 0)')
    expect(html).not.toContain('overflow:auto')
  })

  it('drops a palette entry that could close the style element', () => {
    const html = buildSandboxHtml({ ...base, palette: { '--color-text-primary': 'red}</style><script>' } })
    expect(html).not.toContain('</style><script>')
  })

  it('admits the asset origin only when the payload offers a chart URL', () => {
    const plain = buildSandboxHtml(base)
    expect(plain).toContain("script-src 'unsafe-inline';")
    const served = buildSandboxHtml({ ...base, origin: 'https://app.example', chartUrl: 'https://app.example/chart.umd.js' })
    expect(served).toContain("script-src 'unsafe-inline' https://app.example;")
    // The library is fetched by the sandbox, so the document itself stays small.
    expect(served).not.toContain('Chart.js v4')
    expect(served.length).toBeLessThan(plain.length + 200)
  })

  it('fetches the chart asset only for a fragment that draws with it', () => {
    const html = buildSandboxHtml({ ...base, origin: 'https://app.example', chartUrl: 'https://app.example/chart.umd.js' })
    expect(html).toContain('library.src = payload.chartUrl')
    expect(html).toContain('needsChart(code) ? chartLibrary() : Promise.resolve()')
    // An inline fallback keeps charts working where no addressable origin exists.
    expect(html).toContain('inline.textContent = payload.chartSource')
  })

  it('escapes a closing script sequence in the widget payload', () => {
    const html = buildSandboxHtml({ ...base, code: '<script>parent.postMessage("</script>", "*")</script>' })
    expect(html).not.toContain('<script>parent.postMessage')
    expect(html).toContain('\\u003c/script>')
  })

  it('insets widget content from the frame so labels do not touch its edge', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain('body{padding:0 12px}')
  })

  it('measures content only, so the reported height can shrink with the column', () => {
    const html = buildSandboxHtml(base)
    // The document element's scrollHeight is never below the frame viewport, which would pin every
    // later report to the tallest height the frame ever had.
    expect(html).not.toContain('documentElement.scrollHeight')
  })

  it('runs the fragment inline scripts, which parsed markup never executes', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("root.querySelectorAll('script')")
    expect(html).toContain('live.textContent = original.textContent')
  })

  it('renders a streamed prefix without running its scripts, and settles once', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("data.type === 'widget:update') render(String(data.code || ''), false)")
    expect(html).toContain("data.type === 'widget:finalize') render(String(data.code || ''), true)")
    // The mounted fragment keeps the mode it was mounted with; the first push only follows a stream.
    expect(html).toContain('render(payload.code, !payload.streaming)')
    expect(buildSandboxHtml({ ...base, streaming: true })).toContain('"streaming":true')
  })

  it('drops a half-written tag from a streamed prefix', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain('root.innerHTML = trimOpenTag(code);')
    expect(html).toContain('code.slice(0, open)')
  })

  it('answers a host handshake it missed while opening', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("data.type === 'widget:host-ready') post('widget:ready', {})")
  })

  it('pauses height reports while a replacement is in flight', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain('if (!heightReady) return;')
  })

  it('sizes the fragment graphic from its viewBox ratio for the current width', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("svg.style.width = '100%'")
    expect(html).toContain('Math.round(width * box.height / box.width)')
  })
})
