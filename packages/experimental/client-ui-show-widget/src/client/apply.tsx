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
import { WidgetNodeView } from './WidgetNodeView.tsx'
import { widgetConversationDefinition } from './widget-node.ts'

/** Scheme the sandbox mirrors; colors are resolved from the live document when a frame is built. */
export interface WidgetThemeState {
  readonly scheme: 'light' | 'dark'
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
  })
  // The presenter writes the tokens onto the document after this event, so a frame reads them next
  // frame. Only the scheme is kept here: the palette is resolved from the live document whenever a
  // sandbox document is built, so a widget never inherits colors captured before the theme settled.
  ctx.effect(() => ctx.on('theme/change', (snapshot) => {
    requestAnimationFrame(() => {
      theme.set({ scheme: snapshot.active.colorScheme })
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
