import { describe, expect, it, vi } from 'vitest'
import { forwardWheel, safeWidgetLink } from '../src/client/interaction.ts'

describe('widget interaction guards', () => {
  it('allows only ordinary http and https links', () => {
    expect(safeWidgetLink('https://example.com/a')).toBe('https://example.com/a')
    expect(safeWidgetLink('mailto:test@example.com')).toBeNull()
    expect(safeWidgetLink('javascript:alert(1)')).toBeNull()
    expect(safeWidgetLink('data:text/html,<script>alert(1)</script>')).toBeNull()
  })

  it('forwards wheel travel to the nearest conversation scroller', () => {
    const scrollBy = vi.fn()
    const origin = { closest: () => ({ scrollBy }) } as unknown as Element
    expect(forwardWheel(origin, 48)).toBe(true)
    expect(scrollBy).toHaveBeenCalledWith({ top: 48, behavior: 'auto' })
    expect(forwardWheel(origin, Number.NaN)).toBe(false)
  })
})
