import z from '@deepseek-ai/schemastery'

/** Bounds applied to widget arguments before a tool result is recorded. */
export interface Config {
  /** Maximum UTF-8 size in bytes of one widget fragment; a larger `code` is rejected as a correctable argument error. */
  maxCodeBytes: number
  /** Maximum length of the normalized widget title shown above and inside the sandboxed frame. */
  maxTitleLength: number
  /** Maximum number of loading messages one call may record for the rendering placeholder. */
  maxLoadingMessages: number
}

export const Config: z<Config> = z.object({
  maxCodeBytes: z.number().min(1024).max(4 * 1024 * 1024).default(256 * 1024),
  maxTitleLength: z.number().min(1).max(500).default(200),
  maxLoadingMessages: z.number().min(1).max(32).default(8),
})
