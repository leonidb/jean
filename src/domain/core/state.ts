/** The state of the whole, and what one module has to know from another. */

import { agents } from '../agents/index.ts'
import type { CoreConfig, CoreState, HandOver, NewEvent, Parts } from '../contracts/core.ts'
import type { FetchedEvent, ViewFacts } from '../contracts/mailbox.ts'
import type { MessageNames } from '../contracts/messages.ts'
import type { NotifierState } from '../contracts/notifier.ts'
import type { SendCommand } from '../contracts/routing.ts'
import type { SupervisorState } from '../contracts/supervisor.ts'
import type { AgentName, AgentRole, DeliveredVia, StoredEvent } from '../contracts/vocabulary.ts'
import { mailbox } from '../mailbox/index.ts'
import { messages } from '../messages/index.ts'
import { notifier } from '../notifier/index.ts'
import { playbooks } from '../playbooks/index.ts'
import { resolution } from '../resolution/index.ts'
import { routing } from '../routing/index.ts'
import { supervisor } from '../supervisor/index.ts'
import { tasks } from '../tasks/index.ts'
import { triggers } from '../triggers/index.ts'

export type Whole = Parts & {
  readonly config: CoreConfig
  readonly startedAt: number
  readonly after: number
  readonly notifier: NotifierState
  readonly supervisor: SupervisorState
  /** Whoever connected or called since the server started. */
  readonly seen: ReadonlyMap<AgentName, Seen>
  /** How each message first reached each agent. */
  readonly reached: ReadonlyMap<AgentName, ReadonlyMap<number, DeliveredVia>>
}

type Seen = {
  /** Only while it is connected. */
  readonly liveRole?: AgentRole
  readonly connectedAt?: number
  /** Its last call since it connected. */
  readonly calledAt?: number
}

export const wholeOf = (state: CoreState): Whole => state as unknown as Whole
export const stateOf = (whole: Whole): CoreState => whole as unknown as CoreState

// ── The fold ─────────────────────────────────────────────────────

export function fold(state: Whole, event: StoredEvent): Whole {
  const known = { ...state, after: event.id, agents: agents.fold(state.agents, event) }
  const isKnown = (name: AgentName) => isAgent(known, name)
  const board = { ...known, tasks: tasks.fold(state.tasks, event, isKnown, orchestratorOf(known)) }
  return {
    ...board,
    mailbox: mailbox.fold(state.mailbox, event, () => readersOf(board, event)),
    triggers: triggers.fold(state.triggers, event),
    playbooks: playbooks.fold(state.playbooks, event),
    notifier: notifier.observeEvent(state.notifier, event),
    supervisor: supervisor.fold(state.supervisor, event),
  }
}

// ── Who is who ───────────────────────────────────────────────────

export const orchestratorOf = (state: Whole): AgentName | undefined => agents.orchestratorOf(state.agents)
/** Has ever connected as one. */
export const isAgent = (state: Whole, name: AgentName): boolean => agents.isDojoAgent(state.agents, name)
const liveRoleOf = (state: Whole, name: AgentName): AgentRole | undefined => state.seen.get(name)?.liveRole
export const isConnected = (state: Whole, name: AgentName): boolean => liveRoleOf(state, name) !== undefined
export const roleOf = (state: Whole, name: AgentName): AgentRole | undefined =>
  agents.roleOf(state.agents, name, liveRoleOf(state, name))

// ── Messages ─────────────────────────────────────────────────────

export const readersOf = (state: Whole, event: StoredEvent): readonly AgentName[] =>
  resolution.resolve(event, {
    orchestrator: orchestratorOf(state),
    subscribersOf: (taskId) => tasks.subscribersOf(state.tasks, taskId),
  })

export const mailOf = (state: Whole, agent: AgentName): readonly number[] =>
  mailbox.mailboxOf(state.mailbox, agent).map(({ id }) => id)

export function messageFor(state: Whole, reader: AgentName, mail: FetchedEvent) {
  const names: MessageNames = {
    titleOf: (taskId) => tasks.taskOf(state.tasks, taskId)?.title,
    orchestrator: orchestratorOf(state),
    roleOf: (name) => roleOf(state, name),
  }
  return messages.messageFor(mail, reader, names, tasks.momentOf(state.tasks, mail.event.id))
}

/** The kinds in which somebody speaks. A human who changes a task's status doesn't. */
const SPEECH: ReadonlySet<string> = new Set(['send', 'task-comment', 'memory'])

export const viewFor = (state: Whole, reader: AgentName): ViewFacts => ({
  roleOf: (name) => roleOf(state, name),
  senderOf: (event) => (SPEECH.has(event.type) ? resolution.authorOf(event) : undefined),
  wordsOf: (event) => messageFor(state, reader, { event, code: mailbox.codeFor(event) }).message,
})

/** The first way counts. Of what isn't in the mailbox any more, none is kept. */
export function reach(state: Whole, agent: AgentName, ids: readonly number[], via: DeliveredVia): Whole {
  const before = state.reached.get(agent)
  const ways = mailOf(state, agent).flatMap((id): [number, DeliveredVia][] => {
    const way = before?.get(id) ?? (ids.includes(id) ? via : undefined)
    return way === undefined ? [] : [[id, way]]
  })
  return { ...state, reached: new Map(state.reached).set(agent, new Map(ways)) }
}

// ── Where a message goes ─────────────────────────────────────────

const routeOf = (state: Whole, cmd: SendCommand, senderPeerDescription?: string) =>
  routing.decideSend(cmd, {
    orchestrator: orchestratorOf(state),
    liveRole: liveRoleOf(state, cmd.to),
    isDojoAgentEver: isAgent(state, cmd.to),
    senderPeerDescription,
  })

/** What is for a chat or another dojo is handed over instead. */
export const hasMailbox = (state: Whole, name: AgentName): boolean =>
  routeOf(state, { from: name, to: name, text: '' }).route === 'queue'

export function send<Then>(
  state: Whole,
  cmd: SendCommand,
  then: (event: NewEvent, isSent: boolean) => Then,
  senderPeerDescription?: string,
): Then | HandOver<Then> {
  const decision = routeOf(state, cmd, senderPeerDescription)
  const { stream } = decision
  if (decision.route === 'queue') return then({ type: 'send', stream, data: decision.data }, true)
  return {
    handOver: cmd,
    tried: (delivered) => then({ type: 'send', stream, data: decision.data(delivered) }, delivered),
  }
}
