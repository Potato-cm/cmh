/** Only ordinary web links leave a widget iframe. */
export function safeWidgetLink(href: string): string | null {
  try {
    const url = new URL(href, 'https://widget.invalid')
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Forward wheel travel to the nearest host scroll container. */
export function forwardWheel(origin: Element, deltaY: number): boolean {
  const scroller = origin.closest('[data-conversation-scroll]')
  if (scroller === null || !Number.isFinite(deltaY) || deltaY === 0) return false
  scroller.scrollBy({ top: deltaY, behavior: 'auto' })
  return true
}
