/** Sidebar account launcher and locally authoritative sign-out action. */
import { useEffect, useRef, useState } from 'react'
import {
  Toast, Menu, IconEllipsisOutlineMedium, IconPaperPlaneOutlineRegular, IconRefreshOutlineRegular,
  IconSettingsOutlineRegular, IconUserOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountSectionInjected } from './AccountSection.tsx'
import { SignOutDialog } from './SignOutDialog.tsx'
import { SignInDialog } from './SignInDialog.tsx'
import { LogoutIcon } from './LogoutIcon.tsx'
import { AccountAvatar } from './AccountAvatar.tsx'
import { formatWanToken } from './formatBalance.ts'
import type {} from './account-ui.ts'
import css from './AccountMenu.module.css'

/** Account launcher composed by the settings shell. */
export type AccountMenuProps = PropsRuntime<'settings.launcher'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

/** The signed-in label stays empty while the profile loads.
 * @param props - sidebar geometry, settings navigation and account operations.
 * @returns account menu launcher.
 */
export function AccountMenu({
  subscribeSessionExpired, subscribeModelSignInRequired, wide, settingsShortcut, openSettings, openOnboarding, settingsOpen,
  useAccount, useTheme, signOut, hasRunningAccountTasks, refreshAccount,
  contactUs, showLogin, showSimLogin, start, cancel, avatarFailed, t, sim,
}: AccountMenuProps) {
  // The launcher outlives the panel, so a false-to-true edge is one Settings entry:
  // re-renders, section switches and tab switches inside one open must not read again.
  const settingsWasOpen = useRef(false)
  useEffect(() => {
    if (settingsOpen && !settingsWasOpen.current) void refreshAccount()
    settingsWasOpen.current = settingsOpen
  }, [refreshAccount, settingsOpen])
  const account = useAccount(state => state)
  const colorScheme = useTheme(snapshot => snapshot.active.colorScheme)
  const deepseekSignedIn = account.view?.status === 'credential-stored'
  const mobileworkUser = account.mobileworkUser
  const signedIn = deepseekSignedIn || mobileworkUser !== undefined
  const [signInNotice, setSignInNotice] = useState(0)
  useEffect(() => subscribeModelSignInRequired?.(() => { setSignInNotice(value => value + 1) }), [subscribeModelSignInRequired])
  const [expiryNotice, setExpiryNotice] = useState(false)
  useEffect(() => subscribeSessionExpired?.(() => { setExpiryNotice(true) }), [subscribeSessionExpired])
  const profile = account.details?.profile
  const profileLabel = profile === undefined ? null : profile.status === 'ready'
    ? profile.value.name ?? profile.value.contact ?? null : null
  const mobileworkLabel = mobileworkUser === undefined ? null
    : mobileworkUser.realName || mobileworkUser.userName || null
  const label = profileLabel ?? mobileworkLabel ?? t('signedIn')
  const initial = mobileworkUser?.realName?.charAt(0) || mobileworkUser?.userName?.charAt(0)
  const [open, setOpen] = useState(false)
  const [usageError, setUsageError] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [signOutImpact, setSignOutImpact] = useState<boolean | 'unknown'>()
  const requestSignOut = async () => {
    setBusy(true)
    try { setSignOutImpact(await hasRunningAccountTasks()); setOpen(false) }
    catch (_error) { setSignOutImpact('unknown'); setOpen(false) }
    finally { setBusy(false) }
  }
  // The plugin's start publishes `loginFailed` before it rejects, so the dialog owns the report.
  const beginSignIn = (): void => {
    setOpen(false)
    if (showSimLogin !== undefined) showSimLogin()
    else void start().catch(() => undefined)
  }
  const refreshBalance = async (): Promise<void> => {
    if (sim === undefined) return
    await sim.getRemainTokenCount().catch(() => undefined)
  }
  const openUsage = async (): Promise<void> => {
    if (sim === undefined) return
    const popup = window.open('about:blank', '_blank')
    const result = await sim.getUsagePageUrl().catch(() => undefined)
    if (result?.ok === true && popup !== null) {
      setOpen(false)
      trigger.current?.focus()
      popup.opener = null
      popup.location.href = result.url
    } else if (result?.ok === true) {
      setOpen(false)
      trigger.current?.focus()
      window.open(result.url, '_blank', 'noopener,noreferrer')
    } else {
      popup?.close()
      setUsageError(true)
    }
  }
  const card = mobileworkUser !== undefined && sim !== undefined
    ? <div className={css.accountCard}>
      <span className={css.cardAvatar}>
        <AccountAvatar avatar={undefined} avatarFailed={avatarFailed} initial={initial} />
      </span>
      <div className={css.cardBody}>
        <span className={css.cardName}>{label}</span>
        <div className={css.cardBalanceRow}>
          <button type="button" className={css.balanceButton} onClick={() => { void openUsage() }}>
            <span className={css.balanceLabel}>{t('simBalance')}</span>
            <span className={css.balanceValue}>
              {account.mobileworkBalanceStatus === 'ready' && account.mobileworkBalance !== null && account.mobileworkBalance !== undefined
                ? formatWanToken(account.mobileworkBalance, t('simBalanceUnit'))
                : t(account.mobileworkBalanceStatus === 'failed' ? 'balanceUnavailable' : 'loading')}
            </span>
          </button>
          <button type="button" className={css.refreshButton} aria-label={t('refreshBalance')}
            disabled={account.mobileworkBalanceStatus === 'loading'} onClick={() => { void refreshBalance() }}>
            <IconRefreshOutlineRegular size={14} />
          </button>
        </div>
      </div>
    </div>
    : undefined
  return <div className={css.root} data-inset={signedIn && wide}>
    {signInNotice > 0 && <Toast key={signInNotice} text={t('modelSignInRequired')} onDone={() => { setSignInNotice(0) }} />}
    {expiryNotice && <Toast text={t('sessionExpired')} onDone={() => { setExpiryNotice(false) }} />}
    {usageError && <Toast text={t('simUsageUnavailable')} onDone={() => { setUsageError(false) }} />}
    <Menu open={open} side="top" portal autoFocus className={css.anchor} listClassName={signedIn ? undefined : css.signedOutMenu}
      header={card}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!signedIn} aria-label={t('menu')}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
        {signedIn
          ? <span className={css.avatar} data-avatar-status={account.avatar?.status}>
            <AccountAvatar avatar={account.avatar} avatarFailed={avatarFailed} initial={initial} />
          </span>
          : <IconEllipsisOutlineMedium size={14} />}
        {wide && <span className={css.label}>{signedIn ? label : t('more')}</span>}
      </button>}
      items={[
        { id: 'settings', label: t('settings'), icon: <IconSettingsOutlineRegular size={14} />,
          ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        { id: 'contact', label: t('contactUs'), icon: <IconPaperPlaneOutlineRegular size={14} /> },
        ...(signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon />, disabled: busy }]
          : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineRegular size={14} /> }]),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'settings') { setOpen(false); trigger.current?.focus(); openSettings() }
        else if (id === 'contact') { setOpen(false); contactUs() }
        else if (id === 'signin') beginSignIn()
        else if (!deepseekSignedIn && mobileworkUser !== undefined && sim !== undefined) {
          setOpen(false)
          void sim.signOut().catch(() => undefined)
        } else void requestSignOut()
      }} />
    {account.loginVisible && !account.onboarding && <SignInDialog account={account} colorScheme={colorScheme}
      start={start} cancel={cancel} t={t} sim={sim}
      close={() => { showLogin(false) }} useApiKey={() => { showLogin(false); openOnboarding('deepseek-official') }} />}
    {signedIn && signOutImpact !== undefined && <SignOutDialog running={signOutImpact} signOut={signOut}
      close={() => { setSignOutImpact(undefined) }} t={t} />}
  </div>
}
