/** Tasks: their status, who has them and who is subscribed (`contracts/tasks.ts`). */

import type {
  Roles,
  StatusCommand,
  StatusRefusal,
  Task,
  TaskEvent,
  TaskMoment,
  TasksContract,
  TasksState,
} from '../contracts/tasks.ts'
import {
  type AgentName,
  type StoredEvent,
  type TaskCreatedData,
  type TaskHandedData,
  type TaskStatus,
  type TaskStatusData,
  type TaskUpdatedData,
  type Time,
  taskIdFromStream,
} from '../contracts/vocabulary.ts'

// ── State ────────────────────────────────────────────────────────

type Entry = {
  /** Absent while there are only subscriptions, which are written first. */
  readonly task?: Task
  readonly subscribers: ReadonlySet<AgentName>
  /** Everyone who has owned it, in the order they first got it. */
  readonly owners: readonly AgentName[]
  readonly ownedSince?: Time
  /** By the event's id. */
  readonly moments: ReadonlyMap<number, TaskMoment>
}
type Existing = Entry & { readonly task: Task }
type Board = ReadonlyMap<number, Entry>

const EMPTY: Entry = { subscribers: new Set(), owners: [], moments: new Map() }

const boardOf = (state: TasksState): Board => state as unknown as Board
const stateOf = (board: Board): TasksState => board as unknown as TasksState

const exists = (entry: Entry | undefined): entry is Existing => entry?.task !== undefined
const allOf = (state: TasksState): Existing[] => [...boardOf(state).values()].filter(exists)
function entryOf(state: TasksState, id: number): Existing | undefined {
  const entry = boardOf(state).get(id)
  return exists(entry) ? entry : undefined
}

// ── What may follow what ─────────────────────────────────────────

const STATUSES: readonly unknown[] = ['todo', 'in-progress', 'waiting', 'done', 'cancelled'] satisfies TaskStatus[]

function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return from === 'waiting'
  const closed = from === 'done' || from === 'cancelled'
  return !closed || to === 'todo' || to === 'in-progress'
}

// ── The fold ─────────────────────────────────────────────────────

type Roster = (name: AgentName) => boolean

const isName = (value: unknown): value is AgentName => typeof value === 'string' && value !== ''

function statusIn(value: unknown): TaskStatus | undefined {
  if (value === 'assigned') return 'todo'
  return STATUSES.includes(value) ? (value as TaskStatus) : undefined
}

function withOwner(entry: Existing, owner: AgentName | undefined, ts: Time): Existing {
  if (owner === entry.task.owner) return entry
  const owners = owner === undefined || entry.owners.includes(owner) ? entry.owners : [...entry.owners, owner]
  const previousOwners = owners.filter((name) => name !== owner)
  return { ...entry, owners, ownedSince: ts, task: { ...entry.task, owner, previousOwners } }
}

function withSubscribers<E extends Entry>(entry: E, names: readonly unknown[], isRosterMember: Roster): E {
  const added = names.filter(isName).filter((name) => isRosterMember(name) && !entry.subscribers.has(name))
  return added.length === 0 ? entry : { ...entry, subscribers: new Set([...entry.subscribers, ...added]) }
}

function withMoment(entry: Existing, event: StoredEvent): Existing {
  const { status, owner, waitingFor } = entry.task
  return { ...entry, moments: new Map(entry.moments).set(event.id, { status, owner, waitingFor }) }
}

const fold: TasksContract['fold'] = (state, event, isRosterMember, orchestratorAt) => {
  const id = taskIdFromStream(event.stream)
  if (id === undefined || typeof event.data !== 'object' || event.data === null) return state
  const before = boardOf(state).get(id) ?? EMPTY
  const after = foldEntry(before, event, id, isRosterMember, orchestratorAt)
  if (after === before) return state
  // Frozen, since callers are handed this very object.
  return stateOf(new Map(boardOf(state)).set(id, { ...after, task: after.task && Object.freeze(after.task) }))
}

/** The same entry when the event changes nothing. */
function foldEntry(entry: Entry, event: StoredEvent, id: number, isRosterMember: Roster, seat?: AgentName): Entry {
  const { agent } = event.data as { agent?: unknown }
  switch (event.type) {
    case 'task-subscribed':
      return withSubscribers(entry, [agent], isRosterMember)
    case 'task-unsubscribed':
      if (!isName(agent) || !entry.subscribers.has(agent)) return entry
      return { ...entry, subscribers: new Set([...entry.subscribers].filter((name) => name !== agent)) }
    case 'task-created':
      return entry.task ? entry : create(entry, event, id, isRosterMember, seat)
    default:
      return exists(entry) ? foldExisting(entry, event, isRosterMember) : entry
  }
}

const isFormat1 = (event: StoredEvent): boolean => (event.format ?? 1) === 1

function create(entry: Entry, event: StoredEvent, id: number, isRosterMember: Roster, seat?: AgentName): Existing {
  const { title, description, playbook, queue } = event.data as TaskCreatedData
  const at = { createdAt: event.ts, statusSince: event.ts, lastEventAt: event.ts }
  const task: Task = { id, title, description, status: 'todo', previousOwners: [], ...at }
  const created = { ...entry, task: { ...task, playbook: playbook ?? undefined } }
  if (!isFormat1(event)) return created
  const owner = isName(queue) && isRosterMember(queue) ? queue : undefined
  return withSubscribers(withOwner(created, owner, event.ts), [owner, seat], isRosterMember)
}

function foldExisting(entry: Existing, event: StoredEvent, isRosterMember: Roster): Existing {
  const task: Task = { ...entry.task, lastEventAt: event.ts }
  switch (event.type) {
    case 'task-comment':
      return { ...entry, task }

    case 'task-updated': {
      const { title = task.title, description = task.description, playbook } = event.data as TaskUpdatedData
      const next = playbook === undefined ? task.playbook : (playbook ?? undefined)
      return { ...entry, task: { ...task, title, description, playbook: next } }
    }

    case 'task-status': {
      const data = event.data as TaskStatusData
      const status = statusIn(data.to)
      if (status === undefined) return entry
      const statusSince = status === task.status ? task.statusSince : event.ts
      const { waitingFor, waitingNote, waitingUntil }: Partial<TaskStatusData> = status === 'waiting' ? data : {}
      const park = { waitingFor, waitingNote, waitingUntil, waitingUntilReported: undefined }
      return withMoment({ ...entry, task: { ...task, status, statusSince, ...park } }, event)
    }

    case 'task-handed': {
      const { agent, description = task.description } = event.data as TaskHandedData
      if (agent !== undefined && !isName(agent)) return entry
      const handed = withOwner({ ...entry, task: { ...task, description } }, agent, event.ts)
      return withMoment(isFormat1(event) ? withSubscribers(handed, [agent], isRosterMember) : handed, event)
    }

    case 'task-due': {
      const { waitingUntil } = event.data as { waitingUntil?: unknown }
      const next: Task = waitingUntil === task.waitingUntil ? { ...task, waitingUntilReported: true } : task
      return withMoment({ ...entry, task: next }, event)
    }

    default:
      return entry
  }
}

// ── Decisions ────────────────────────────────────────────────────

const refuse = <R>(refusal: R): { ok: false; refusal: R } => ({ ok: false, refusal })

/** Part of something else that Jean writes, so the agent isn't told of it. */
const subscribed = (agent: AgentName): TaskEvent => ({ type: 'task-subscribed', data: { agent, actor: 'infra' } })

function handTo({ task, subscribers }: Existing, agent: AgentName, by: { actor: string; note?: string }): TaskEvent[] {
  const previous = task.owner === undefined ? {} : { previousAgent: task.owner }
  const handed: TaskEvent = { type: 'task-handed', data: { agent, ...previous, ...by } }
  return subscribers.has(agent) ? [handed] : [subscribed(agent), handed]
}

const decideCreate: TasksContract['decideCreate'] = (data, { orchestrator }, playbookExists, actorRole) => {
  if (actorRole === 'worker') return refuse({ kind: 'worker-forbidden', act: 'create' })
  if (data.playbook !== undefined && !playbookExists(data.playbook)) {
    return refuse({ kind: 'unknown-playbook', playbook: data.playbook })
  }
  const created: TaskEvent = { type: 'task-created', data }
  return { ok: true, events: orchestrator === undefined ? [created] : [subscribed(orchestrator), created] }
}

function statusRefusal(task: Task, { from, to, actorRole, waitingFor }: StatusCommand): StatusRefusal | undefined {
  const { status, statusSince, owner } = task
  if (actorRole === 'worker') return { kind: 'worker-forbidden', act: 'status' }
  if (from !== status) return { kind: 'not-in-that-status', from, status, statusSince, owner }
  if (!canTransition(from, to)) return from === to ? { kind: 'same-status', status } : { kind: 'only-reopen', from, to }
  if (to === 'waiting' && waitingFor === undefined) return { kind: 'waiting-for-required' }
  if (to === 'in-progress' && owner === undefined) return { kind: 'owner-required' }
  return undefined
}

const decideStatus: TasksContract['decideStatus'] = (state, cmd) => {
  const entry = entryOf(state, cmd.taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  const refusal = statusRefusal(entry.task, cmd)
  if (refusal) return refuse(refusal)
  const { from, to, actor, actorRole, waitingFor, waitingNote, waitingUntil } = cmd
  const data: TaskStatusData = {
    from,
    to,
    actor,
    ...(actorRole !== undefined && { actorRole }),
    ...(to === 'waiting' && { waitingFor }),
    ...(to === 'waiting' && waitingNote !== undefined && { waitingNote }),
    ...(to === 'waiting' && waitingUntil !== undefined && { waitingUntil }),
  }
  return { ok: true, events: [{ type: 'task-status', data }] }
}

const isAgent = (roles: Roles, name: AgentName): boolean => name === roles.orchestrator || roles.isWorker(name)

const decideAssign: TasksContract['decideAssign'] = (state, { taskId, owner: next, actor, actorRole }, roles) => {
  const entry = entryOf(state, taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  if (actorRole === 'worker') return refuse({ kind: 'worker-forbidden', act: 'assign' })
  if (next !== null && !isAgent(roles, next)) return refuse({ kind: 'not-an-agent', name: next })
  const { status, owner } = entry.task
  if (next === (owner ?? null)) return { ok: true, events: [] }
  if (next !== null) return { ok: true, events: handTo(entry, next, { actor }) }
  if (status !== 'todo') return refuse({ kind: 'not-in-todo', status })
  return { ok: true, events: [{ type: 'task-handed', data: { previousAgent: owner, actor } }] }
}

const decideHandBack: TasksContract['decideHandBack'] = (state, { taskId, actor, note }, roles) => {
  const entry = entryOf(state, taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  const { owner } = entry.task
  if (owner !== actor || !roles.isWorker(actor)) return refuse({ kind: 'not-the-owner', owner })
  if (roles.orchestrator === undefined) return refuse({ kind: 'no-orchestrator' })
  return { ok: true, events: handTo(entry, roles.orchestrator, { note, actor }) }
}

const decideUpdate: TasksContract['decideUpdate'] = (state, cmd, playbookExists) => {
  const entry = entryOf(state, cmd.taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  if (cmd.actorRole === 'worker') return refuse({ kind: 'worker-forbidden', act: 'update' })
  const { title, description, playbook } = cmd
  if (typeof playbook === 'string' && !playbookExists(playbook)) return refuse({ kind: 'unknown-playbook', playbook })
  const { task } = entry
  const changes: TaskUpdatedData = {
    ...(title !== undefined && title !== task.title && { title }),
    ...(description !== undefined && description !== task.description && { description }),
    ...(playbook !== undefined && playbook !== (task.playbook ?? null) && { playbook }),
  }
  if (Object.keys(changes).length === 0) return { ok: true, events: [] }
  return { ok: true, events: [{ type: 'task-updated', data: { ...changes, actor: cmd.actor } }] }
}

const decideSubscribe: TasksContract['decideSubscribe'] = (state, cmd, isRosterMember) => {
  const entry = entryOf(state, cmd.taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  if (cmd.actorRole === 'worker') return refuse({ kind: 'worker-forbidden', act: 'subscribe' })
  if (!isRosterMember(cmd.agent)) return refuse({ kind: 'not-a-mailbox-holder', name: cmd.agent })
  if (entry.subscribers.has(cmd.agent)) return refuse({ kind: 'already-subscribed' })
  return { ok: true, data: { agent: cmd.agent, actor: cmd.actor, queued: true } }
}

const decideUnsubscribe: TasksContract['decideUnsubscribe'] = (state, cmd) => {
  const entry = entryOf(state, cmd.taskId)
  if (!entry) return refuse({ kind: 'unknown-task' })
  if (cmd.actorRole === 'worker') return refuse({ kind: 'worker-forbidden', act: 'unsubscribe' })
  if (cmd.agent === entry.task.owner) return refuse({ kind: 'is-the-owner', owner: cmd.agent })
  if (!entry.subscribers.has(cmd.agent)) return refuse({ kind: 'not-subscribed' })
  return { ok: true, data: { agent: cmd.agent, actor: cmd.actor } }
}

// ── Questions ────────────────────────────────────────────────────

/** The latest time that can be read. */
function latest(times: readonly Time[]): Time | undefined {
  let newest: { at: Time; ms: number } | undefined
  for (const at of times) {
    const ms = Date.parse(at)
    if (ms > (newest?.ms ?? Number.NEGATIVE_INFINITY)) newest = { at, ms }
  }
  return newest?.at
}

const supervisionLoadOf: TasksContract['supervisionLoadOf'] = (state, agent) => {
  const own = allOf(state).filter(({ task }) => task.owner === agent)
  const engaged = own.filter(({ task }) => task.status === 'in-progress')
  const claim = latest(
    engaged.flatMap(({ task: { statusSince }, ownedSince = statusSince }) => [statusSince, ownedSince]),
  )
  return {
    engagedTaskIds: engaged.map(({ task }) => task.id),
    holdsUndone: engaged.length > 0 || own.some(({ task }) => task.status === 'waiting'),
    ...(claim !== undefined && { newestStallingClaim: claim }),
  }
}

export const tasks: TasksContract = {
  initial: () => stateOf(new Map()),
  fold,
  all: (state) => allOf(state).map(({ task }) => task),
  taskOf: (state, id) => boardOf(state).get(id)?.task,
  subscribersOf: (state, taskId) => [...(entryOf(state, taskId)?.subscribers ?? [])],
  momentOf: (state, eventId) => {
    for (const { moments } of boardOf(state).values()) if (moments.has(eventId)) return moments.get(eventId)
    return undefined
  },
  supervisionLoadOf,
  nextTaskId: (state) => Math.max(0, ...allOf(state).map(({ task }) => task.id)) + 1,
  canTransition,
  resolveActorRole: (claimed, registered) => registered ?? (claimed === 'worker' ? 'worker' : undefined),
  decideCreate,
  decideStatus,
  decideAssign,
  decideUpdate,
  decideHandBack,
  decideSubscribe,
  decideUnsubscribe,
}
