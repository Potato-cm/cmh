/** Client operations for the default MobileWork SIM sign-in path. */
import type { MobileworkView, SimBalanceResult, SimSignInChallenge, SimUsageUrlResult } from '@deepseek-ai/dsh-mobilework-account/types'

/** Host actions exposed to the account sign-in dialog and sidebar. */
export interface SimSignInOperations {
  /** @param phone - full phone number kept on the Host side. @param challenge - optional completed slider answer.
   * @returns client-safe state after the attempt settles. */
  start(phone: string, challenge?: SimSignInChallenge): Promise<MobileworkView>
  /** @returns client-safe state after cancelling the active attempt. */
  cancel(): Promise<MobileworkView>
  /** @returns client-safe token balance, without the access token. */
  getRemainTokenCount(): Promise<SimBalanceResult>
  /** @returns client-safe URL of the configured usage page. */
  getUsagePageUrl(): Promise<SimUsageUrlResult>
  /** @returns after removing the stored MobileWork grant. */
  signOut(): Promise<void>
}
