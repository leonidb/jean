/** How long everything waits. Each can be set with a `JEAN_` variable. */

import type { CoreConfig } from '../domain/contracts/core.ts'
import type { HeadlessConfig } from '../domain/contracts/headless.ts'

export type AttentionConfig = CoreConfig & {
  /** How often the timers run. */
  notifyTickMs: number
  superviseTickMs: number
}

const isWait = (ms: number): boolean => Number.isFinite(ms) && ms > 0

function waitFrom(variable: string, otherwise: number): number {
  const ms = Number(process.env[variable])
  return isWait(ms) ? ms : otherwise
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export function attentionConfig(given: Partial<AttentionConfig> = {}): AttentionConfig {
  const backoffMs = (process.env.JEAN_NUDGE_BACKOFF_MS ?? '').split(',').map(Number).filter(isWait)
  const { notifier, supervisor } = {
    notifier: {
      nudgeIntervalMs: waitFrom('JEAN_NUDGE_INTERVAL_MS', MINUTE),
      backoffMs: backoffMs.length > 0 ? backoffMs : [2 * MINUTE, 5 * MINUTE, 10 * MINUTE],
    },
    supervisor: {
      dailyReminderMs: waitFrom('JEAN_DAILY_REMINDER_MS', DAY),
      stuckAfterMs: waitFrom('JEAN_STUCK_AFTER_MS', 30 * MINUTE),
      probeTimeoutMs: waitFrom('JEAN_PROBE_TIMEOUT_MS', 5 * MINUTE),
      senseiReminderMs: waitFrom('JEAN_SENSEI_REMINDER_MS', 10 * MINUTE),
      idlePingAfterMs: waitFrom('JEAN_IDLE_PING_AFTER_MS', DAY),
    },
    ...given,
  }
  const { senseiReminderMs, probeTimeoutMs, stuckAfterMs } = supervisor
  return {
    notifier,
    supervisor,
    // Often enough that nothing comes a whole wait too late.
    notifyTickMs: given.notifyTickMs ?? Math.min(MINUTE / 4, notifier.nudgeIntervalMs, ...notifier.backoffMs),
    superviseTickMs: given.superviseTickMs ?? Math.min(MINUTE, senseiReminderMs, probeTimeoutMs, stuckAfterMs),
  }
}

export const headlessConfig = (given: Partial<HeadlessConfig> = {}): HeadlessConfig => ({
  retryBackoffMs: waitFrom('JEAN_HEADLESS_RETRY_BACKOFF_MS', MINUTE),
  spawnTimeoutMs: waitFrom('JEAN_HEADLESS_TIMEOUT_MS', 20 * MINUTE),
  librarianDraftModel: process.env.JEAN_LIBRARIAN_DRAFT_MODEL ?? 'haiku',
  librarianReviewModel: process.env.JEAN_LIBRARIAN_REVIEW_MODEL ?? 'sonnet',
  ...given,
})
