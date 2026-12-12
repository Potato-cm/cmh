/** Allowlisted design-guidance modules. */
export const GUIDANCE_MODULES = ['diagram', 'mockup', 'interactive', 'art', 'chart'] as const

/** One allowlisted design-guidance module. */
export type GuidanceModule = typeof GUIDANCE_MODULES[number]

/**
 * Normalize model-supplied modules into the allowlist.
 * @param input - string or array of requested module names.
 * @returns normalized modules in allowlist order.
 */
export function parseModules(input: string | readonly string[]): GuidanceModule[] {
  const values = typeof input === 'string'
    ? input.trim().startsWith('[')
      ? parseJsonArray(input)
      : input.split(/[\s,]+/)
    : input
  const seen = new Set<GuidanceModule>()
  for (const raw of values) {
    const value = raw.trim()
    if (GUIDANCE_MODULES.includes(value as GuidanceModule)) seen.add(value as GuidanceModule)
  }
  return GUIDANCE_MODULES.filter(module => seen.has(module))
}

function parseJsonArray(input: string): string[] {
  try {
    const value: unknown = JSON.parse(input)
    return Array.isArray(value) ? value.map(item => String(item)) : []
  } catch {
    return []
  }
}

const CORE = `# Visualizer Core Design System

## Philosophy
- **Seamless**: users should not notice where the host UI ends and the widget begins.
- **Flat**: no gradients, mesh backgrounds, noise textures, or decorative effects.
- **Compact**: show the essential inline; explain the rest in your response text.
- **Text goes in your response, visuals go in the tool.**

## Streaming
- HTML: short \`<style>\` → content HTML → \`<script>\` last.
- SVG: \`<defs>\` → visual elements immediately.
- Prefer inline \`style="..."\`; keep any \`<style>\` block under about 15 lines.
- No comments, emoji, gradients, shadows, blur, glow, or neon effects.
- No dark or colored backgrounds on outer containers. The outer container is transparent.
- Typography: h1 15px, h2 14px, h3 13px with weight 500; body 13px weight 400 and line-height 1.6. Never use 600 or 700.
- Sentence case only. Never use \`position: fixed\`.
- Raw fragment only: no DOCTYPE, \`<html>\`, \`<head>\`, or \`<body>\`.
- Local images use absolute workspace paths. The host rewrites them. Do not hand-write \`data:\` URLs.
- External resources are unavailable inside the widget sandbox. Chart.js is injected by the host when the \`chart\` module is loaded.
- Every shape and text element needs an explicit inline color. CSS utility color classes are unavailable.

## CSS variables
Use host-provided variables: \`--color-text-primary\`, \`--color-text-secondary\`, \`--color-background-primary\`, \`--color-background-secondary\`, \`--color-border-tertiary\`, \`--color-border-info\`, and \`--color-text-info\`.

## Accessibility
- HTML widgets begin with a visually-hidden \`<h2>\` containing a one-sentence summary.
- SVG widgets use \`role="img"\` with \`<title>\` and \`<desc>\` as first children.`

const PALETTE = `# Color Palette
Use flat ramps with seven levels: 50 lightest fill, 100-200 light fills, 400 midtone, 600 accent/stroke, 800-900 text on light backgrounds.
Light mode: 50 fill + 600 stroke + 800 title. Dark mode: 800 fill + 200 stroke + 100 title.
Use at most two color ramps per diagram. Pair color with labels, shapes, or line style.`

const SVG = `# SVG Setup Rules
- viewBox is fixed to \`"0 0 680 H"\`; 680 must not change. Root \`<svg>\` uses \`width="100%"\`.
- H is the bottommost element plus 20px. Safe area is x=8..672, y=8..(H-8): diagrams line up with the surrounding prose instead of being inset.
- One SVG per tool call. No rotated text. Connector paths use \`fill="none"\`.
- Put reusable markers in \`<defs>\`, then visual elements immediately.
- Estimate box width as \`max(title_chars * 7, subtitle_chars * 6) + 24\`.`

const DIAGRAM = `# Diagram Guidance
- Flowchart: sequential processes, cause and effect, decision trees. Prefer one direction, max 4-5 nodes.
- Structural diagram: containment and nesting. Outermost rounded rect with 20px inner padding, max 2-3 levels.
- Illustrative diagram: build intuition with simplified physical cross-sections or spatial metaphors.
- Cycles are HTML steppers, not rings. Never draw a ring for an event loop or Krebs cycle.
- Label arrows and keep node text short. Put explanation in response prose.`

const UI = `# UI Components
- Flat, clean surfaces with 0.5px borders and generous whitespace.
- Use native \`button\`, \`input\`, \`select\`, \`textarea\`, \`label\`.
- Cards use \`var(--color-background-primary)\`, \`var(--border-radius-lg)\`, 0.5px \`var(--color-border-tertiary)\`, padding 1rem 1.25rem.
- Metric cards use \`var(--color-background-secondary)\`, no border, radius-md, 1rem padding.
- Round every displayed number. Use \`minmax(0, 1fr)\` grids. Do not embed markdown tables in widgets.
- Contained mockups sit on a background surface. Full-width dashboards do not need one.`

const INTERACTIVE = `# Interactive Guidance
- Use HTML for sliders, buttons, toggles, live state displays, and charts.
- Keep prose explanations in the normal response text.
- Handle filtering, sorting, toggling, and calculations locally in JS.
- Steppers show stacked content during streaming; JS steppers are fine after streaming.
- Cycles use an HTML stepper with a position indicator and wrap from the last stage to the first.`

const CHART = `# Charts (Chart.js)
The host injects the Chart.js UMD script before widget code. Do not emit a script src URL.
- Every \`<canvas>\` needs \`role="img"\`, a descriptive \`aria-label\`, and fallback text.
- Never rely on color alone; pair each series with a secondary visual cue.
- Canvas cannot resolve CSS variables; use hardcoded hex.
- Set height on the wrapper div, never on the canvas element.
- Horizontal bar wrapper height is \`bars * 40 + 80\` pixels minimum.
- Use unique IDs for multiple charts. Pad bubble/scatter ranges about 10%.
- For <=12 categories set \`scales.x.ticks: { autoSkip: false, maxRotation: 45 }\`.
- Negative values use \`-$5M\`, not \`$-5M\`.
- Disable the default legend and use custom HTML.`

const ART = `# Art and illustration
- Use SVG with the same viewBox and safe-area rules.
- Fill the canvas; art should feel rich, not sparse.
- Use bold flat colors and theme-aware contrast.
- Layer overlapping opaque shapes for depth.
- Use organic \`<path>\`, \`<ellipse>\`, and \`<circle>\` forms.
- Create texture with repetition: parallel lines, dots, hatching. No raster effects.
- Use \`<g transform="rotate()">\` for radial geometric patterns.`

const SECTIONS: Record<GuidanceModule, string> = {
  diagram: DIAGRAM,
  mockup: INTERACTIVE,
  interactive: INTERACTIVE,
  art: ART,
  chart: CHART,
}

/**
 * Compose design guidance for the selected modules.
 * @param modules - selected guidance modules.
 * @returns composed guidance text.
 */
export function buildGuidance(modules: readonly GuidanceModule[]): string {
  const selected = modules.length === 0 ? ['diagram' as GuidanceModule] : [...modules]
  const includeSvg = selected.includes('diagram') || selected.includes('art')
  const includeUi = selected.some(module => ['mockup', 'interactive', 'chart'].includes(module))
  const parts = [CORE, PALETTE]
  if (includeSvg) parts.push(SVG)
  if (includeUi) parts.push(UI)
  for (const module of selected) parts.push(SECTIONS[module])
  return parts.join('\n\n')
}
