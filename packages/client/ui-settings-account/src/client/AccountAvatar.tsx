/** Shared account picture with an icon fallback for missing or unavailable images. */
import { IconUserOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AccountAvatarSnapshot } from './account-avatar.ts'
import css from './AccountAvatar.module.css'

/**
 * Render a decorative avatar next to the account identity.
 * @param props - shared browser load outcome, failure reporter, and optional name initial.
 * @returns picture, name initial, or the default account icon.
 */
export function AccountAvatar({ avatar, avatarFailed, initial }: {
  avatar: AccountAvatarSnapshot | undefined
  avatarFailed: (snapshot: AccountAvatarSnapshot) => void
  initial?: string | undefined
}) {
  return avatar?.status === 'ready'
    ? <img className={css.image} src={avatar.url} alt="" referrerPolicy="no-referrer"
      onError={() => { avatarFailed(avatar) }} />
    : initial ? <span className={css.initial} aria-hidden="true">{initial}</span>
      : <IconUserOutlineMedium size={16} />
}
