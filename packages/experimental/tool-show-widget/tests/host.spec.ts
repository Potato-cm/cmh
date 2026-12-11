import { describe, expect, it } from 'vitest'
import { buildGuidance, parseModules } from '../src/guidance.ts'
import { validateWidgetInput } from '../src/show-widget.ts'
import { VISUALIZER_PROMPT } from '../src/prompt.ts'

const config = { maxCodeBytes: 1024, maxTitleLength: 40, maxLoadingMessages: 4 }

describe('widget_guidelines', () => {
  it('normalizes string, JSON array string, and array inputs', () => {
    expect(parseModules('diagram, chart')).toEqual(['diagram', 'chart'])
    expect(parseModules('["art","chart"]')).toEqual(['art', 'chart'])
    expect(parseModules(['mockup', 'unknown'])).toEqual(['mockup'])
  })

  it('composes core guidance and only requested module sections', () => {
    const text = buildGuidance(['chart'])
    expect(text).toContain('# Visualizer Core Design System')
    expect(text).toContain('# Charts (Chart.js)')
    expect(text).not.toContain('# Diagram Guidance')
  })
})

describe('show_widget validation', () => {
  it('accepts a bounded fragment with loading messages', () => {
    expect(validateWidgetInput(config, {
      title: 'Revenue chart',
      code: '<canvas id="chart"></canvas>',
      loadingMessages: '["Preparing data","Rendering chart"]',
    })).toEqual([])
  })

  it('rejects empty, oversized, full-document, and malformed input', () => {
    expect(validateWidgetInput(config, { title: '', code: '<svg></svg>', loadingMessages: '["Ready"]' })).not.toEqual([])
    expect(validateWidgetInput(config, { title: 'Big', code: 'x'.repeat(2000), loadingMessages: '["Ready"]' })).not.toEqual([])
    expect(validateWidgetInput(config, { title: 'Doc', code: '<!DOCTYPE html><html></html>', loadingMessages: '["Ready"]' })).not.toEqual([])
    expect(validateWidgetInput(config, { title: 'None', code: '<svg></svg>', loadingMessages: '[]' })).not.toEqual([])
  })
})

describe('visualizer prompt section', () => {
  it('keeps trigger rules and tool call sequence', () => {
    expect(VISUALIZER_PROMPT).toContain('<instructions_for_visualizer>')
    expect(VISUALIZER_PROMPT).toContain('widget_guidelines')
    expect(VISUALIZER_PROMPT).toContain('show_widget')
    expect(VISUALIZER_PROMPT).toContain('inline Chart.js chart')
  })
})
