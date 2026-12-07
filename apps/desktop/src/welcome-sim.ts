/** MobileWork sign-in wiring for the native welcome window. */
import type { MobileworkView, SimSignInChallenge } from '@deepseek-ai/dsh-mobilework-account/types'

/** MobileWork operations available before the workspace is visible. */
export interface DesktopWelcomeMobileworkBackend {
  /** @returns the current client-safe SIM state. */
  state(): Promise<MobileworkView>
  /** @param phone - MobileWork phone number. @param challenge - optional slider trace. @returns state after submitting. */
  start(phone: string, challenge?: SimSignInChallenge): Promise<MobileworkView>
  /** @returns client-safe state after cancelling the active attempt. */
  cancel(): Promise<MobileworkView>
}

/** Private SIM channels, installed only while the welcome window exists. */
export const SIM_WELCOME_IPC = {
  simState: 'dsh-welcome:sim-state',
  simStart: 'dsh-welcome:sim-start',
  simCancel: 'dsh-welcome:sim-cancel',
  simComplete: 'dsh-welcome:sim-complete',
} as const

/** SIM operations handed to the welcome IPC bridge. */
export interface SimWelcomeOperations {
  /** @returns the current client-safe MobileWork state. */
  simState(): Promise<MobileworkView>
  /** @param phone - MobileWork phone number. @param challenge - optional slider trace. @returns state after submitting. */
  startSimSignIn(phone: string, challenge?: SimSignInChallenge): Promise<MobileworkView>
  /** @returns client-safe state after cancelling the active SIM attempt. */
  cancelSimSignIn(): Promise<MobileworkView>
  /** @returns after the workspace opens with the committed MobileWork grant. */
  completeSimSignIn(): Promise<void>
}

/**
 * Bind SIM operations to the welcome backend and workspace entry.
 * @param welcomeBackend - Host-backed welcome operations, absent before initialization.
 * @param enterWorkspace - opens the main workspace after a committed grant.
 * @returns the four SIM operations for the IPC bridge.
 */
export function simWelcomeOperations(
  welcomeBackend: { readonly mobilework: DesktopWelcomeMobileworkBackend } | undefined,
  enterWorkspace: () => Promise<void>,
): SimWelcomeOperations {
  const mobilework = (): DesktopWelcomeMobileworkBackend => {
    if (welcomeBackend === undefined) throw new Error('desktop welcome: backend unavailable')
    return welcomeBackend.mobilework
  }
  return {
    simState: () => mobilework().state(),
    startSimSignIn: (phone, challenge) => mobilework().start(phone, challenge),
    cancelSimSignIn: () => mobilework().cancel(),
    completeSimSignIn: enterWorkspace,
  }
}
