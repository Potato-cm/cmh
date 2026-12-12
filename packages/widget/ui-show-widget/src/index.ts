/** Host Loader entry declaring the inline widget render limits; rendering belongs to the Client. */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { WidgetRenderConfig } from './types.ts'

/** Frame height and capture deadline; the browser receives them through its synced Config. */
export type Config = WidgetRenderConfig

/** Render limits synced to the browser; both bound the resources one sandboxed frame may consume. */
export const Config = Schema.object({
  maxFrameHeight: Schema.natural().min(120).max(4096).default(1600).volatile(),
  captureTimeoutMs: Schema.natural().min(100).max(60_000).default(5_000).volatile(),
})

/**
 * Register the browser renderer without Host behavior; the Loader validates the entry's Config, and the browser face
 * receives its volatile fields.
 * @param _ctx - Host context; unused.
 * @param _config - validated Config; unused on the Host.
 */
export function apply(_ctx: Context, _config: Config): void {}
