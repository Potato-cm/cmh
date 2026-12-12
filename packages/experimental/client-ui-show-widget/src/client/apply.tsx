import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { WidgetRenderConfig } from '../types.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import { resolvePalette } from './palette.ts'
import { WidgetNodeView } from './WidgetNodeView.tsx'
import { widgetConversationDefinition } from './widget-node.ts'

/** Palette state the sandbox mirrors: the host scheme plus every resolved token. */
export interface WidgetThemeState {
  readonly scheme: 'light' | 'dark'
  readonly palette: Readonly<Record<string, string>>
}

export const name = 'client-ui-show-widget'
export const inject = ['slots', 'locale', 'theme', 'uiConversation']

/**
 * @param ctx - browser plugin context.
 * @param config - Host-synced render limits, read whenever a widget renders or starts a capture.
 */
export function apply(ctx: Context, config: SyncedConfig<WidgetRenderConfig>): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'client-ui-show-widget: dictionaries')
  const theme = createSnapshotStore<WidgetThemeState>({
    scheme: ctx.theme.getTheme().active.colorScheme,
    palette: resolvePalette(),
  })
  // The presenter writes the palette onto the document after this event, so colors are read next frame.
  ctx.effect(() => ctx.on('theme/change', (snapshot) => {
    requestAnimationFrame(() => {
      theme.set({ scheme: snapshot.active.colorScheme, palette: resolvePalette() })
    })
  }), 'client-ui-show-widget: theme changes')
  ctx.uiConversation.events.register(widgetConversationDefinition)
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'show-widget',
    locale: NS,
    inject: () => ({
      theme,
      maxFrameHeight: config.maxFrameHeight,
      captureTimeoutMs: config.captureTimeoutMs,
    }),
  }, WidgetNodeView))
}
