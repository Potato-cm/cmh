/** Account authorization dialog; SIM is the default tab when the Remote is available. */
import { useEffect, useState } from 'react'
import { Button, IconCloseOutlineRegular, IconLoadingOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AccountSnapshot } from './AccountSection.tsx'
import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { MobileworkView } from '@deepseek-ai/dsh-mobilework-account/types'
import type { SimSignInChallenge } from '@deepseek-ai/dsh-mobilework-account/types'
import type { SimSignInOperations } from './sim-contract.ts'
import { SimSlider } from './SimSlider.tsx'
import type { AccountKey } from './locales.ts'
import { authorizeUrlWithTheme } from './authorize-url.ts'
import css from './SignInDialog.module.css'

const SIM_RETRY_SECONDS = 60

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

/** @param props - safe account state, localized copy, and user actions. @returns login dialog. */
export function SignInDialog({ account, colorScheme, start, cancel, close, useApiKey, t, sim }: {
  account: AccountSnapshot
  /** Resolved scheme of the active application theme; the copied link carries it. */
  colorScheme: 'light' | 'dark'
  start: () => Promise<void>
  cancel: (id: SignInAttemptId) => Promise<void>
  close: () => void
  useApiKey: () => void
  t: (key: AccountKey) => string
  /** Optional default SIM sign-in path; absent when the account Remote is unavailable. */
  sim?: SimSignInOperations | undefined
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copyResult, setCopyResult] = useState<{ messageKey: 'copiedLink' | 'copyFailed' } | null>(null)
  const tab = sim === undefined ? 'browser' : 'sim'
  const [phone, setPhone] = useState('')
  const [ant, setAnt] = useState('')
  const [dogJson, setDogJson] = useState('')
  const [simView, setSimView] = useState<MobileworkView | null>(null)
  const [simBusy, setSimBusy] = useState(false)
  const [simFailed, setSimFailed] = useState(false)
  const [retryIn, setRetryIn] = useState(0)
  const attempt = account.view?.attempt
  useEffect(() => { setCopyResult(null) }, [attempt?.id, attempt?.authorizeUrl])
  useEffect(() => {
    if (copyResult === null) return
    const timer = setTimeout(() => { setCopyResult(null) }, 2000)
    return () => { clearTimeout(timer) }
  }, [copyResult])
  const authorizeUrl = attempt?.authorizeUrl
  const phase = attempt?.phase
  const active = busy || phase === 'initializing' || phase === 'waiting-browser' || phase === 'exchanging' || phase === 'committing'
  const expired = phase === 'expired'
  const localFailure = failed || account.loginFailed || account.failed
  const error = localFailure || phase === 'failed'
  const failureKey = !localFailure
    && phase === 'failed' && attempt?.errorCode === 'no-response' ? 'noResponse'
    : !localFailure && phase === 'failed' && attempt?.errorCode === 'conflict' ? 'conflict'
      : 'failed'
  const waiting = active && !error
  const committing = phase === 'committing'
  useEffect(() => {
    if (tab !== 'browser' || account.view?.status !== 'credential-stored') return
    close()
  }, [account.view?.status, close, tab])
  useEffect(() => { setAnt(''); setDogJson('') }, [simView?.attempt?.slider?.id])
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try { await action() } catch { setFailed(true) } finally { setBusy(false) }
  }
  const dismiss = () => {
    if (committing || busy) return
    if (tab === 'sim') {
      if (simBusy) return
      if (sim !== undefined && simView?.attempt?.phase === 'waiting-confirmation') void cancelSim()
      close()
      return
    }
    if (active && attempt) void run(async () => { await cancel(attempt.id); close() })
    else close()
  }
  const retry = async () => {
    if (active && attempt) await cancel(attempt.id)
    await start()
  }
  const copyLink = async (authorizeUrl: string) => {
    try {
      await navigator.clipboard.writeText(authorizeUrlWithTheme(authorizeUrl, colorScheme))
      setCopyResult({ messageKey: 'copiedLink' })
    } catch { setCopyResult({ messageKey: 'copyFailed' }) }
  }
  const startSim = async (answer?: SimSignInChallenge) => {
    if (sim === undefined || simBusy) return
    setSimBusy(true)
    setSimFailed(false)
    try {
      const challenge = answer ?? (ant || dogJson ? { ant, dogJson } : undefined)
      const state = await sim.start(phone, challenge)
      setSimView(state)
      if (state.status === 'credential-stored' || state.attempt?.phase === 'succeeded') close()
    } catch { setSimFailed(true) } finally { setSimBusy(false) }
  }
  const cancelSim = async () => {
    if (sim === undefined) return
    setSimBusy(true)
    try { setSimView(await sim.cancel()) }
    catch { setSimFailed(true) } finally { setSimBusy(false) }
  }
  const cooling = retryIn > 0
  useEffect(() => {
    if (!cooling) return
    const timer = setInterval(() => { setRetryIn(value => Math.max(0, value - 1)) }, 1000)
    return () => { clearInterval(timer) }
  }, [cooling])
  const simPhase = simView?.attempt?.phase
  const simWaiting = simPhase === 'waiting-confirmation' || simPhase === 'committing'
  const simError = simFailed || simPhase === 'failed'
  const simSuccess = simView?.status === 'credential-stored' || simPhase === 'succeeded'
  useEffect(() => {
    if (cooling || simPhase !== 'waiting-confirmation') return
    setSimView(null)
  }, [cooling, simPhase])
  const simDescriptionKey: AccountKey = simError && simView?.attempt?.errorCode === 'conflict' ? 'simConflict'
    : simError ? 'simError'
      : simPhase === 'slider-required' ? 'simSliderPrompt'
        : simWaiting ? 'simWaiting' : 'simDescription'
  const title = tab === 'sim' ? t(simError ? 'failureTitle' : 'simTitle')
    : error ? t('failureTitle') : active ? t('browserTitle') : expired ? t('timeoutTitle') : t('loginTitle')
  return <Modal open headless title={title} onClose={dismiss} className={css.dialog as string}>
    <div className={css.content}>
      <div className={css.header}>
        <h2 className={css.title}>{title}</h2>
        <button type="button" className={css.close} aria-label={t('close')} onClick={dismiss}>
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
      {tab === 'sim' ? <>
        {!simSuccess && simPhase !== 'slider-required' && <p className={css.description}>{t(simDescriptionKey)}</p>}
        {simError && <p className={css.simError}>{simView?.attempt?.errorMessage || t('simError')}</p>}
        {!simSuccess && simPhase !== 'slider-required' && <input className={css.input} data-sim-phone type="tel" inputMode="tel"
          autoComplete="tel" aria-label={t('simPhoneLabel')} placeholder={t('simPhonePlaceholder')}
          value={phone} onChange={(event) => { setPhone(event.target.value) }} />}
        {simPhase === 'slider-required' && simView?.attempt?.slider && <SimSlider
          ant={simView.attempt.slider.id}
          captcha={simView.attempt.slider.captcha}
          hint={t('simSliderPrompt')}
          solvedHint={t('simSliderSolved')}
          onSolved={(challenge) => {
            setAnt(challenge.ant)
            setDogJson(challenge.dogJson)
            setSimView(null)
            setRetryIn(SIM_RETRY_SECONDS)
            void startSim(challenge)
          }}
        />}
      </> : waiting ? <p className={css.description}>
        {t('browserPrompt')}<button type="button" className={css.link} disabled={!authorizeUrl}
          onClick={authorizeUrl ? () => { void copyLink(authorizeUrl) } : undefined}>
          {t(copyResult?.messageKey ?? 'copyLink')}
        </button>{t('browserDescription')}
      </p> : <p className={css.description}>
        {error ? t(failureKey) : expired ? t('timeoutDescription') : t('loginDescription')}
      </p>}
    </div>
    {(tab !== 'sim' || simPhase !== 'slider-required') && <div className={css.actions}>
      {tab !== 'sim' && <Button variant="outline" className={css.secondaryButton} disabled={committing || busy}
        onClick={active ? dismiss : useApiKey}>
        {t(active ? 'cancel' : 'addApiKey')}
      </Button>}
      <Button variant="primary" className={css.primaryButton} disabled={tab === 'sim'
        ? simSuccess || retryIn > 0 || simBusy || (simPhase === 'slider-required' ? dogJson === '' : phone.trim() === '')
        : busy || committing || waiting || account.view === undefined}
      aria-label={tab === 'sim' ? undefined : waiting ? t('waiting') : undefined}
      onClick={() => { if (tab === 'sim') void startSim(); else void run(retry) }}>
        {tab === 'sim'
          ? simSuccess ? t('simLoggedIn')
            : retryIn > 0 ? formatCountdown(retryIn)
              : simBusy || simWaiting ? <IconLoadingOutlineRegular className={css.spinner} /> : t('simSignIn')
          : waiting ? <IconLoadingOutlineRegular className={css.spinner} /> : t(expired || error ? 'retry' : 'signIn')}
      </Button>
    </div>}
  </Modal>
}
