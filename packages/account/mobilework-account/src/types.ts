/** Client-safe MobileWork sign-in state. Credentials and raw phone numbers never cross the Remote. */
import type {} from '@deepseek-ai/cordis'

/** Stable phases rendered by the settings dialog. */
export type SimSignInPhase = 'initializing' | 'pushing' | 'slider-required' | 'waiting-confirmation' | 'committing' | 'succeeded' | 'cancelled' | 'failed'

/** Safe failure classifications rendered through the caller's locale dictionary. */
export type SimSignInErrorCode = 'config' | 'network' | 'protocol' | 'timeout' | 'rejected' | 'storage' | 'conflict'

/** Slider challenge returned by the push endpoint. */
export interface SimCaptcha {
  readonly type: string
  readonly backgroundImage: string
  readonly templateImage: string
  readonly backgroundImageTag?: string | undefined
  readonly templateImageTag?: string | undefined
  readonly backgroundImageWidth?: number | undefined
  readonly backgroundImageHeight?: number | undefined
  readonly templateImageWidth?: number | undefined
  readonly templateImageHeight?: number | undefined
}

/** Slider challenge identity and challenge payload returned by the push endpoint. */
export interface SimSlider {
  readonly id: string
  readonly captcha: SimCaptcha
}

/** Renderer-completed slider answer; `dogJson` is the serialized slider trace. */
export interface SimSignInChallenge {
  readonly ant: string
  readonly dogJson: string
}

/** Latest SIM attempt; the phone number is masked and no token is present. */
export interface SimAttemptView {
  readonly id: string
  readonly phase: SimSignInPhase
  readonly phone: string
  readonly errorCode?: SimSignInErrorCode | undefined
  /** Sanitized backend failure reason, present when the server supplied one. */
  readonly errorMessage?: string | undefined
  readonly slider?: SimSlider | undefined
}

/** Client-safe identity fields from a stored MobileWork grant. */
export interface SimUserView {
  readonly realName?: string | undefined
  readonly userName?: string | undefined
  readonly phoneNumber?: string | undefined
  readonly orgName?: string | undefined
}

/** Stored-credential presence, safe identity, and the latest client-safe attempt. */
export interface MobileworkView {
  readonly status: 'signed-out' | 'credential-stored'
  readonly attempt: SimAttemptView | null
  readonly user?: SimUserView | undefined
}

/** Token envelope from the SIM result endpoint. */
export interface SimTokenData {
  readonly token: string
  /** Original token string before prefix normalization. */
  readonly rawToken?: string | undefined
  readonly tokenHead?: string | undefined
  readonly user?: Record<string, string | number | boolean | null> | undefined
}

/** Parsed push response. */
export type PushOutcome =
  | { readonly kind: 'state'; readonly state: string }
  | { readonly kind: 'slider'; readonly slider: SimSlider }
  | { readonly kind: 'error'; readonly message: string }

/** Parsed poll response. */
export type PollOutcome =
  | { readonly kind: 'token'; readonly data: SimTokenData }
  | { readonly kind: 'error'; readonly message: string }

/** Session liveness outcome; unknown deliberately preserves the local credential. */
export type SimProbeStatus = 'active' | 'expired' | 'unknown'

/** Client-safe balance result; failures keep the token in the Host. */
export type SimBalanceResult =
  | { readonly ok: true; readonly balance: number | null }
  | { readonly ok: false; readonly error: string }

/** Client-safe usage-page URL result. */
export type SimUsageUrlResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string }
