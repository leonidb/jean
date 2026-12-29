/**
 * The cast — typed fixture agents (spec §5: "typed roles, including an agent
 * failing at a rate").
 *
 * An agent is offered its mailbox, and its declared reliability says which events it
 * acts on this round. Unreliability is baseline, not a defect (spec §0): a failing
 * agent is the case the announcement ladder exists for.
 */

import type { AgentName, AgentRole, StoredEvent } from '../contracts/vocabulary.ts'
import type { Rng } from './rng.ts'

export type Behaviour =
  /** Acts on everything offered. */
  | { kind: 'reliable' }
  /** Each offered event is independently dropped with probability `rate` —
   *  the §5 failing-at-a-rate role. */
  | { kind: 'failing'; rate: number }
  /** Never acts. The down-agent case. */
  | { kind: 'silent' }
  /** §5's unresponsive role: HEARS every wake (delivery accepted) and acts
   *  on nothing — the accepted-but-ignored case the never-loud bounds
   *  measure, distinct from `silent` (whose deliveries are refused). */
  | { kind: 'unresponsive' }

export type CastSpec = {
  name: AgentName
  role: AgentRole
  behaviour: Behaviour
}

export type CastAgent = {
  name: AgentName
  role: AgentRole
  behaviour: Behaviour
  /** The events this agent chooses to act on, out of those offered. */
  actsOn: (offered: readonly StoredEvent[], rng: Rng) => StoredEvent[]
}

export function createCast(specs: readonly CastSpec[]): CastAgent[] {
  const names = new Set<string>()
  for (const s of specs) {
    if (names.has(s.name)) throw new Error(`duplicate cast name: ${s.name}`)
    names.add(s.name)
  }
  return specs.map((spec) => {
    return {
      name: spec.name,
      role: spec.role,
      behaviour: spec.behaviour,
      actsOn: (offered, rng) => {
        switch (spec.behaviour.kind) {
          case 'reliable':
            return [...offered]
          case 'failing': {
            const rate = spec.behaviour.rate
            return offered.filter(() => !rng.chance(rate))
          }
          case 'silent':
          case 'unresponsive':
            return []
        }
      },
    }
  })
}
