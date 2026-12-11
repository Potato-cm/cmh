/** Host palette entries a widget sandbox inherits, resolved to concrete colors the iframe can use. */

/**
 * Sandbox aliases mapped to the host's design tokens. The guidance tells the
 * model to color with `--color-*`; the iframe is a separate document, so the
 * plugin resolves each host token to a concrete color and injects both names
 * there. A widget that paints `var(--color-background-primary)` then follows the
 * host scheme instead of falling back to the browser default.
 */
export const PALETTE_TOKENS: Readonly<Record<string, string>> = {
  '--color-text-primary': '--dsw-alias-label-primary',
  '--color-text-secondary': '--dsw-alias-label-secondary',
  '--color-text-tertiary': '--dsw-alias-label-tertiary',
  '--color-background-primary': '--dsw-alias-bg-layer-1',
  '--color-background-secondary': '--dsw-alias-bg-layer-2',
  '--color-border-tertiary': '--dsw-alias-border-l2',
  '--color-border-info': '--dsw-alias-border-l1',
  '--color-text-info': '--dsw-alias-link',
  '--color-accent': '--dsw-alias-brand-primary',
  '--color-error': '--dsw-alias-state-error-primary',
  '--color-success': '--dsw-alias-state-success-primary',
  '--color-warning': '--dsw-alias-state-warn-primary',
}

/** One color that is safe to interpolate into the sandbox stylesheet. */
const SAFE_COLOR = /^[#a-z0-9(),.%\s/-]+$/iu

/**
 * Resolve one host custom property to the color the browser paints with it.
 * Custom properties keep unresolved `var()` references when read directly, so
 * the probe element makes the browser perform the substitution.
 * @param token - custom property name defined on the host body.
 * @returns the computed color, or an empty string when the host does not define it.
 */
function resolveColor(token: string): string {
  const probe = document.createElement('div')
  probe.style.cssText = `position:absolute;visibility:hidden;color:var(${token})`
  probe.setAttribute('aria-hidden', 'true')
  document.body.append(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  return SAFE_COLOR.test(value) ? value : ''
}

/**
 * Resolve every sandbox alias, plus the host token each one mirrors, for injection into the iframe.
 * @returns custom property values keyed by name; unresolved entries are omitted.
 */
export function resolvePalette(): Readonly<Record<string, string>> {
  const palette: Record<string, string> = {}
  for (const [alias, token] of Object.entries(PALETTE_TOKENS)) {
    const value = resolveColor(token)
    if (value !== '') {
      palette[alias] = value
      palette[token] = value
    }
  }
  return palette
}
