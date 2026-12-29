/** What several modules ask about a name. */

import { RESERVED_NAMES } from './contracts/agents.ts'
import type { AgentName } from './contracts/vocabulary.ts'

export const isName = (value: unknown): value is AgentName => typeof value === 'string' && value !== ''

export const isReserved = (name: AgentName): boolean => (RESERVED_NAMES as readonly string[]).includes(name)
