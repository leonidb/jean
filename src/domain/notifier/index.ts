/** When an agent is told that mail is waiting (`contracts/notifier.ts`). */

import type {
  AgentNotifyFacts,
  AnnounceEffect,
  NotifierConfig,
  NotifierContract,
  NotifierState,
} from '../contracts/notifier.ts'
import type { AgentName } from '../contracts/vocabulary.ts'

/** What one session of an agent was told. */
type Episode = {
  readonly told: ReadonlySet<number>
  readonly toldAt?: number
  /** The step of the ladder that comes next. */
  readonly rung: number
  /** Decided, and not reported back yet. It counts from when it was decided. */
  readonly inFlight?: { readonly at: number; readonly rung: number }
}
type Episodes = ReadonlyMap<AgentName, Episode>

const FRESH: Episode = { told: new Set(), rung: 0 }

const episodesOf = (state: NotifierState): Episodes => state as unknown as Episodes
const stateOf = (episodes: Episodes): NotifierState => episodes as unknown as NotifierState

/** When the agent is told next, and which step follows then. */
function nextFor(episode: Episode, facts: AgentNotifyFacts, config: NotifierConfig): { due: number; rung: number } {
  const { told, toldAt = Number.NEGATIVE_INFINITY, rung } = episode
  const lastCall = facts.lastActivityAt ?? Number.NEGATIVE_INFINITY
  const isNew = (id: number) => !told.has(id)
  if (facts.blockingIds.some(isNew)) return { due: Number.NEGATIVE_INFINITY, rung: 0 }
  if (facts.pendingIds.some(isNew) || lastCall > toldAt) {
    return { due: Math.max(lastCall, toldAt) + config.nudgeIntervalMs, rung: 0 }
  }
  const step = config.backoffMs[Math.min(rung, config.backoffMs.length - 1)] as number
  return { due: toldAt + step, rung: rung + 1 }
}

export const notifier: NotifierContract = {
  initial: () => stateOf(new Map()),

  validateConfig({ nudgeIntervalMs, backoffMs }) {
    const isTime = (ms: number) => Number.isFinite(ms) && ms > 0
    if (backoffMs.length === 0) return { ok: false, refusal: { kind: 'empty-ladder' } }
    if (![nudgeIntervalMs, ...backoffMs].every(isTime)) return { ok: false, refusal: { kind: 'non-positive-interval' } }
    const at = backoffMs.findIndex((ms, i) => i > 0 && ms < (backoffMs[i - 1] as number))
    return at === -1 ? { ok: true } : { ok: false, refusal: { kind: 'shrinking-ladder', at } }
  },

  decide(state, { now, agents }, config) {
    const next = new Map(episodesOf(state))
    const effects: AnnounceEffect[] = []
    for (const facts of agents) {
      const { name, pendingIds, blockingIds } = facts
      const episode = next.get(name) ?? FRESH
      const { due, rung } = nextFor(episode, facts, config)
      if (pendingIds.length === 0 || now < due) continue
      next.set(name, { ...episode, inFlight: { at: now, rung } })
      effects.push({
        kind: 'announce',
        to: name,
        ids: [...pendingIds],
        pendingCount: pendingIds.length,
        hasBlocking: blockingIds.length > 0,
      })
    }
    return { next: stateOf(next), effects }
  },

  applyOutcome(state, outcome) {
    const { inFlight, ...episode } = episodesOf(state).get(outcome.agent) ?? FRESH
    const told = new Set([...episode.told, ...outcome.ids])
    let next: Episode
    if (outcome.kind === 'carried') next = { ...episode, inFlight, told }
    else if (!outcome.accepted) next = episode
    else next = { ...episode, told, ...(inFlight && { toldAt: inFlight.at, rung: inFlight.rung }) }
    return stateOf(new Map(episodesOf(state)).set(outcome.agent, next))
  },

  observeEvent(state, event) {
    if (event.type !== 'register') return state
    const next = new Map(episodesOf(state))
    next.delete((event.data as { agent?: AgentName } | null)?.agent as AgentName)
    return stateOf(next)
  },

  greetOnRegistration: ({ name, role, hasGreeting }) =>
    role === 'sensei' && !hasGreeting ? { kind: 'greet', to: name } : undefined,
}
