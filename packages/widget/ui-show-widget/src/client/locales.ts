/** Locale-owned copy for the inline widget toolview. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Dictionary namespace for the inline widget toolview. */
export const NS = 'show-widget'

/** Chinese dictionary and key source. */
export const zh = {
  'widget.fallbackTitle': '内联组件 {id}',
}

/** Every dictionary key. */
export type ShowWidgetKey = keyof typeof zh

/** English dictionary with the same complete key set. */
export const en: Record<ShowWidgetKey, string> = {
  'widget.fallbackTitle': 'Widget {id}',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Inline widget toolview labels for calls without recorded display facts. */
    'show-widget': ShowWidgetKey
  }
}

/** Japanese copy, checked against the English keys. */
export const ja = {
  'widget.fallbackTitle': 'ウィジェット {id}',
} satisfies Record<keyof typeof en, string>

/** Spanish copy, checked against the English keys. */
export const es = {
  'widget.fallbackTitle': 'Widget {id}',
} satisfies Record<keyof typeof en, string>

/** French copy, checked against the English keys. */
export const fr = {
  'widget.fallbackTitle': 'Widget {id}',
} satisfies Record<keyof typeof en, string>

/** German copy, checked against the English keys. */
export const de = {
  'widget.fallbackTitle': 'Widget {id}',
} satisfies Record<keyof typeof en, string>

/** Russian copy, checked against the English keys. */
export const ru = {
  'widget.fallbackTitle': 'Виджет {id}',
} satisfies Record<keyof typeof en, string>

/** Portuguese copy, checked against the English keys. */
export const pt = {
  'widget.fallbackTitle': 'Widget {id}',
} satisfies Record<keyof typeof en, string>
