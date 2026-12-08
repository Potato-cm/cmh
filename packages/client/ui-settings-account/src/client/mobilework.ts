/** MobileWork identity, balance and SIM operations, isolated from the DeepSeek account flow. */
import type { Context } from '@deepseek-ai/cordis'
import type { SimBalanceResult } from '@deepseek-ai/dsh-mobilework-account/types'
import type {} from '@deepseek-ai/dsh-mobilework-account/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { AccountSnapshot } from './AccountSection.tsx'
import type { SimSignInOperations } from './sim-contract.ts'

/** MobileWork-owned slice of the shared account snapshot. */
export type MobileworkPatch = Pick<AccountSnapshot, 'mobileworkUser' | 'mobileworkBalance' | 'mobileworkBalanceStatus'>

const CLEARED: MobileworkPatch = { mobileworkUser: undefined, mobileworkBalance: undefined, mobileworkBalanceStatus: undefined }

/**
 * Owns every MobileWork client behavior: startup restore, expiry, balance reads and SIM operations.
 * The account plugin only supplies a patch callback; it never calls the MobileWork Remote directly.
 */
export class MobileworkController {
  private balanceRequest: Promise<SimBalanceResult> | undefined
  private disposed = false

  /** @param ctx - client context with the `mobilework` Remote injected. @param patch - applies the MobileWork snapshot slice. */
  constructor(
    private readonly ctx: Context,
    private readonly patch: (value: MobileworkPatch) => void,
  ) {}

  /** Installs startup restore and credential-change expiry effects. */
  attach(): void {
    this.ctx.effect(() => {
      void this.ctx.remote.mobilework.getState().then((result) => {
        if (this.disposed || !result.ok || result.value.user === undefined) return
        this.patch({ mobileworkUser: result.value.user })
        void this.refreshBalance()
        void this.ctx.remote.mobilework.probeSession().then((probe) => {
          if (this.disposed || !probe.ok || probe.value !== 'expired') return
          this.patch(CLEARED)
        }).catch(() => undefined)
      }).catch(() => undefined)
      return () => { this.disposed = true }
    }, 'mobilework: restore identity')
    this.ctx.effect(() => this.ctx.remote.$on('credentials/record-updated', () => {
      void this.ctx.remote.mobilework.getState().then((result) => {
        if (!result.ok || result.value.user !== undefined) return
        this.patch(CLEARED)
      }).catch(() => undefined)
    }), 'mobilework: clear identity on expiry')
  }

  /**
   * Refresh the client-safe token balance; concurrent reads share one request.
   * @returns the resolved balance or a client-safe failure.
   */
  refreshBalance(): Promise<SimBalanceResult> {
    if (this.balanceRequest !== undefined) return this.balanceRequest
    this.patch({ mobileworkBalanceStatus: 'loading' })
    const request = this.ctx.remote.mobilework.getRemainTokenCount()
      .then((result) => {
        if (!result.ok) throw result.error
        if (result.value.ok) this.patch({ mobileworkBalance: result.value.balance, mobileworkBalanceStatus: 'ready' })
        else this.patch({ mobileworkBalanceStatus: 'failed' })
        return result.value
      })
      .catch((): SimBalanceResult => {
        this.patch({ mobileworkBalanceStatus: 'failed' })
        return { ok: false, error: 'balance request failed' }
      })
      .finally(() => { if (this.balanceRequest === request) this.balanceRequest = undefined })
    this.balanceRequest = request
    return request
  }

  /** Client operations used by the SIM dialog and the account menu. */
  readonly operations: SimSignInOperations = {
    start: async (phone, challenge) => {
      const result = await this.ctx.remote.mobilework.startSimSignIn(phone, challenge)
      if (!result.ok) throw result.error
      if (result.value.status === 'credential-stored') {
        this.patch({ mobileworkUser: result.value.user })
        void this.refreshBalance()
      }
      return result.value
    },
    cancel: async () => {
      const result = await this.ctx.remote.mobilework.cancelSimSignIn()
      if (!result.ok) throw result.error
      return result.value
    },
    getRemainTokenCount: () => this.refreshBalance(),
    getUsagePageUrl: async () => {
      const result = await this.ctx.remote.mobilework.getUsagePageUrl()
      if (!result.ok) throw result.error
      return result.value
    },
    signOut: async () => {
      const result = await this.ctx.remote.mobilework.signOut()
      if (!result.ok) throw result.error
      this.patch(CLEARED)
      return undefined
    },
  }

  /** Clears every MobileWork-owned snapshot field. */
  clear(): void { this.patch(CLEARED) }
}
