import { defineTool, ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Config } from './config.ts'

const TITLE_DESCRIPTION = 'Short identifier for this visual, written in the same language the user is using. Must be specific and disambiguating — if the conversation has multiple visuals, this title alone should tell you which one is being referenced. Spaces and hyphens are converted to underscores automatically.'
const CODE_DESCRIPTION = 'SVG or HTML code to render. For SVG: raw code starting with `<svg>` tag. For HTML: raw HTML fragment, do NOT include DOCTYPE, `<html>`, `<head>`, or `<body>` tags.'
const LOADING_DESCRIPTION = 'A JSON-encoded string array of 1–4 loading messages shown while the visual renders, each roughly 5 words long. Write in the same language the user is using.'

function parseLoadingMessages(input: string): string[] {
  const trimmed = input.trim()
  if (!trimmed) return []
  try {
    const value: unknown = JSON.parse(trimmed)
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string')
      .map(item => item.trim())
      .filter(Boolean)
  } catch {
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
}

function normalizeTitle(title: string): string {
  return title.trim().replace(/[\s-]+/g, '_')
}

/** Raw arguments accepted by `show_widget`. */
export interface WidgetInput {
  title: string
  code: string
  loadingMessages: string
}

/**
 * Validate one widget call against the configured bounds.
 * @param config - configured argument bounds.
 * @param args - raw tool arguments.
 * @returns correctable violations to report to the model.
 */
export function validateWidgetInput(config: Config, args: WidgetInput): string[] {
  const title = normalizeTitle(args.title)
  const code = args.code.trim()
  const loadingMessages = parseLoadingMessages(args.loadingMessages)
  const violations: string[] = []
  if (title.length === 0 || title.length > config.maxTitleLength) violations.push('title must be non-empty and within the configured length limit')
  if (code.length === 0) violations.push('code must not be empty')
  if (Buffer.byteLength(code, 'utf8') > config.maxCodeBytes) violations.push('code exceeds maxCodeBytes')
  if (loadingMessages.length === 0 || loadingMessages.length > config.maxLoadingMessages) violations.push('loadingMessages must contain 1 to maxLoadingMessages entries')
  if (/<!doctype|<html[\s>]/i.test(code)) violations.push('code must be a fragment, not a full HTML document')
  return violations
}

/**
 * Build the widget rendering tool.
 * @param config - configured argument bounds.
 * @returns the `show_widget` tool definition.
 */
export function createShowWidgetTool(config: Config): ToolDefinition {
  return defineTool({
    name: 'show_widget',
    description: 'Show visual content — SVG graphics, diagrams, charts, or interactive HTML widgets — that renders inline alongside your text response. Call widget_guidelines before your first show_widget call to load required design guidance. code MUST be a raw SVG/HTML fragment (no `<html>`/`<head>`/`<body>`/`<!DOCTYPE>`); for SVG use a viewBox starting with "0 0 680 ".',
    parameters: {
      title: { type: 'string', required: true, description: TITLE_DESCRIPTION },
      code: { type: 'string', required: true, description: CODE_DESCRIPTION },
      loadingMessages: { type: 'string', required: true, description: LOADING_DESCRIPTION },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text' as const, text: value }],
      presentationMeta: args => ({
        schemaVersion: 1,
        accepted: true,
        title: normalizeTitle(args.title),
        bytes: Buffer.byteLength(args.code, 'utf8'),
        loadingMessages: parseLoadingMessages(args.loadingMessages),
      }),
    },
    execute(args) {
      const violations = validateWidgetInput(config, args)
      if (violations.length > 0) throw new ToolArgsError(violations)
      return Promise.resolve(`Rendered widget: ${normalizeTitle(args.title)}`)
    },
  })
}
