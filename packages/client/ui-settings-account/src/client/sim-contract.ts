/** Client operations for the default MobileWork SIM sign-in path. */
import type { MobileworkView, SimSignInChallenge } from '@deepseek-ai/dsh-mobilework-account/types'

/** Host actions exposed to the account sign-in dialog. */
export interface SimSignInOperations {
  /** @param phone - full phone number kept on the Host side. @param challenge - optional completed slider answer.
   * @returns client-safe state after the attempt settles. */
  start(phone: string, challenge?: SimSignInChallenge | undefined): Promise<MobileworkView>
  /** @returns client-safe state after cancelling the active attempt. */
  cancel(): Promise<MobileworkView>
  /** @returns after removing the stored MobileWork grant. */
  signOut(): Promise<void>
}
