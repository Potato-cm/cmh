import type { Context } from '@deepseek-ai/cordis'
import { Config } from './config.ts'
import { createGuidanceTool } from './guidance-tool.ts'
import { createShowWidgetTool } from './show-widget.ts'
import { VISUALIZER_PROMPT } from './prompt.ts'

export const name = 'tool-show-widget'
export const inject = ['tools', 'systemPrompt']
export { Config }

export function apply(ctx: Context, config: Config) {
  ctx.systemPrompt.section({
    name: 'visualizer:tool',
    order: 3050,
    text: VISUALIZER_PROMPT,
  })

  ctx.effect(() => ctx.tools.register(createGuidanceTool()))
  ctx.effect(() => ctx.tools.register(createShowWidgetTool(config)))
}
