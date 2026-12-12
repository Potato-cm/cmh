/** Palette entries a widget sandbox inherits: fixed light-theme colors, independent of the host scheme. */

/**
 * Sandbox aliases mapped to the host's design token names. The guidance tells the model to color
 * with `--color-*`; the iframe is a separate document, so the plugin injects each alias and its
 * mirrored host token as concrete colors. Values come from a fixed light theme rather than the live
 * host document, whose tokens may be mid-transition when a frame is built.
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

/**
 * Fixed light-theme colors copied from the host's light design tokens. The sandbox mirrors a stable
 * scheme instead of sampling the host document, whose tokens may still be mid-transition when a
 * frame is built, producing mismatched dark text on a dark background.
 */
const LIGHT_PALETTE: Readonly<Record<string, string>> = {
  '--color-text-primary': 'rgb(15, 17, 21)',
  '--color-text-secondary': 'rgb(97, 102, 107)',
  '--color-text-tertiary': 'rgb(129, 133, 140)',
  '--color-background-primary': 'rgb(255, 255, 255)',
  '--color-background-secondary': 'rgb(255, 255, 255)',
  '--color-border-tertiary': 'rgba(0, 0, 0, 0.1)',
  '--color-border-info': 'rgba(0, 0, 0, 0.04)',
  '--color-text-info': 'rgb(65, 118, 230)',
  '--color-accent': 'rgb(15, 17, 21)',
  '--color-error': 'rgb(236, 19, 19)',
  '--color-success': 'rgb(34, 197, 94)',
  '--color-warning': 'rgb(245, 158, 11)',
}

/**
 * Resolve every sandbox alias, plus the host token each one mirrors, for injection into the iframe.
 * @returns custom property values keyed by both the sandbox alias and its host token.
 */
export function resolvePalette(): Readonly<Record<string, string>> {
  const palette: Record<string, string> = {}
  for (const [alias, token] of Object.entries(PALETTE_TOKENS)) {
    const value = LIGHT_PALETTE[alias]
    if (value !== undefined) {
      palette[alias] = value
      palette[token] = value
    }
  }
  return palette
}
