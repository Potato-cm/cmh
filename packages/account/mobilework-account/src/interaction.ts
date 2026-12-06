/** Headless authorization callbacks for the SIM flow. */
import { AuthorizationDeclinedError } from '@deepseek-ai/dsh-authorization'

/** SIM never prompts or notifies through the authorization seam. */
export const headlessInteraction = {
  notify: () => {},
  prompt: async () => {
    throw new AuthorizationDeclinedError()
  },
}
