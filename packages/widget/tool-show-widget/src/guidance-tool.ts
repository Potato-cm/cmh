import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { buildGuidance, parseModules } from './guidance.ts'

/**
 * Build the design-guidance loader tool.
 * @returns the `widget_guidelines` tool definition.
 */
export function createGuidanceTool(): ToolDefinition {
  return defineTool({
    name: 'widget_guidelines',
    description: 'Returns required context for show_widget (CSS variables, colors, typography, layout rules, examples). Call before your first show_widget call. Call again later if you need a different module. Do NOT mention or narrate this call to the user — it is an internal setup step.',
    parameters: {
      modules: {
        oneOf: [
          { type: 'string' },
          { type: 'array', items: { type: 'string' } },
        ],
        required: true,
        description: 'Which module(s) to load. Pick all that fit. Options: diagram, mockup, interactive, art, chart. Pass as an array, a JSON-encoded string array, or a comma-separated list like "diagram,chart".',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text' as const, text: value }],
    },
    execute(args) {
      return Promise.resolve(buildGuidance(parseModules(args.modules)))
    },
  })
}
