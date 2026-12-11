/** Inline widget render configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Render limits the Loader validates on the Host and the browser receives through its synced Config. */
export interface WidgetRenderConfig {
  /** Maximum iframe height in CSS pixels; the sandbox reports at most this height. */
  maxFrameHeight: Volatile<number>
  /** Deadline in milliseconds for one capture-prepare/capture round trip. */
  captureTimeoutMs: Volatile<number>
}
