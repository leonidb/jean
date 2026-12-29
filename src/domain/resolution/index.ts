/** Who reads an event, and who wrote it (`contracts/resolution.ts`). */

import { RESERVED_NAMES } from '../contracts/agents.ts'
import type { ResolutionContext, ResolutionContract } from '../contracts/resolution.ts'
import { type AgentName, type KnownKind, type StoredEvent, taskIdFromStream } from '../contracts/vocabulary.ts'

/** Without leaving out the author: `resolve` does that, for every kind. */
type Resolver = (event: StoredEvent, ctx: ResolutionContext) => readonly unknown[]

const field = (event: StoredEvent, key: string): unknown => (event.data as Record<string, unknown> | null)?.[key]
const isName = (value: unknown): value is AgentName => typeof value === 'string' && value !== ''

const nobody: Resolver = () => []
const theOrchestrator: Resolver = (_event, ctx) => [ctx.orchestrator]
const theAgent: Resolver = (event) => [field(event, 'agent')]
const theSubscribers: Resolver = (event, ctx) => {
  const taskId = taskIdFromStream(event.stream)
  return taskId === undefined ? [] : ctx.subscribersOf(taskId)
}
/** An arrival or a departure, which the one it is about isn't told. */
const theOrchestratorAbout: Resolver = (event, ctx) => {
  const subject = field(event, 'agent')
  return isName(subject) && subject !== ctx.orchestrator ? [ctx.orchestrator] : []
}

/** For a kind that wasn't always mail: without the flag it is history. */
const queued =
  (resolver: Resolver): Resolver =>
  (event, ctx) =>
    field(event, 'queued') === true ? resolver(event, ctx) : []

/** The contract's table. A new kind doesn't compile until it has a line here. */
const READERS: Record<KnownKind, Resolver> = {
  // A translated reply names nobody.
  send: queued((event, ctx) => [field(event, 'agent') ?? ctx.orchestrator]),

  'task-created': theSubscribers,
  'task-handed': theSubscribers,
  'task-status': theSubscribers,
  'task-updated': theSubscribers,
  'task-comment': theSubscribers,
  'task-subscribed': queued(theAgent),
  'task-unsubscribed': nobody,

  'task-due': theOrchestrator,
  'task-reminder': queued(theOrchestrator),
  'worker-status': queued(theOrchestrator),
  'wiki-consolidated': queued(theOrchestrator),
  register: queued(theOrchestratorAbout),
  disconnect: theOrchestratorAbout,

  'agent-probe': queued(theAgent),
  greet: queued(theAgent),
  'trigger-fired': (event, ctx) => (field(event, 'kind') === 'headless' ? [] : theAgent(event, ctx)),

  ack: nobody,
  nudge: nobody,
  'agent-idle': nobody,
  memory: nobody,
  start: nobody,
  'permission-request': nobody,
  'trigger-created': nobody,
  'trigger-updated': nobody,
  'trigger-removed': nobody,
  'playbook-created': nobody,
  'playbook-updated': nobody,
  'playbook-removed': nobody,
  'headless-completed': nobody,
}

/** `agent` is the speaker in these two only; elsewhere the event is for it or about it. */
const AUTHOR_FIELD: Readonly<Record<string, string>> = { send: 'from', 'task-comment': 'agent', memory: 'agent' }

const isReserved = (name: string): boolean => (RESERVED_NAMES as readonly string[]).includes(name)

const authorOf: ResolutionContract['authorOf'] = (event) => {
  const key = Object.hasOwn(AUTHOR_FIELD, event.type) ? AUTHOR_FIELD[event.type] : undefined
  const author = field(event, key ?? 'actor')
  return isName(author) && !isReserved(author) ? author : undefined
}

export const resolution: ResolutionContract = {
  resolve(event, ctx) {
    if (!Object.hasOwn(READERS, event.type)) return []
    const author = authorOf(event)
    const readers = READERS[event.type as KnownKind](event, ctx)
    return readers.filter(isName).filter((name) => name !== author)
  },
  authorOf,
}
