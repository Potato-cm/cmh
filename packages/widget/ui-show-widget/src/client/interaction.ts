/**
 * Only ordinary web links leave a widget iframe.
 * @param href - link target supplied by the sandbox.
 * @returns an absolute web URL, or null for any other scheme.
 */
export function safeWidgetLink(href: string): string | null {
  try {
    const url = new URL(href, 'https://widget.invalid')
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * Forward wheel travel to the nearest host scroll container.
 * @param origin - element that received the wheel message.
 * @param deltaY - vertical travel in pixels.
 * @returns whether a scroll container handled the travel.
 */
export function forwardWheel(origin: Element, deltaY: number): boolean {
  const scroller = origin.closest('[data-conversation-scroll]')
  if (scroller === null || !Number.isFinite(deltaY) || deltaY === 0) return false
  scroller.scrollBy({ top: deltaY, behavior: 'auto' })
  return true
}
