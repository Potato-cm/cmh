import { describe, expect, it } from 'vitest'
import { buildSandboxHtml } from '../src/client/sandbox.ts'

const base = {
  code: '<svg role="img"><title>Example</title></svg>',
  title: 'Example',
  maxHeight: 640,
  theme: 'light' as const,
  palette: { '--color-text-primary': 'rgb(0, 0, 0)', '--dsw-alias-label-primary': 'rgb(0, 0, 0)' },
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

  it('injects the local Chart.js source only for canvas fragments', () => {
    const html = buildSandboxHtml({ ...base, code: '<canvas id="chart"></canvas>', chartSource: 'window.Chart = function Chart() {}' })
    expect(html).toContain('window.Chart = function Chart() {}')
    expect(html).not.toContain('<script src=')
  })

  it('escapes a closing script sequence in the widget payload', () => {
    const html = buildSandboxHtml({ ...base, code: '<script>parent.postMessage("</script>", "*")</script>' })
    expect(html).not.toContain('<script>parent.postMessage')
    expect(html).toContain('\\u003c/script>')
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

  it('sizes the fragment graphic from its viewBox ratio for the current width', () => {
    const html = buildSandboxHtml(base)
    expect(html).toContain("svg.style.width = '100%'")
    expect(html).toContain('Math.round(width * box.height / box.width)')
  })
})
