/**
 * The dojo's vocabulary — event kinds, their data shapes, streams, roles,
 * identities. Names, no logic (design §3).
 *
 * ── THE LOG IS THE ONE THING CARRIED (design §9) ──
 *
 * Every dojo's state IS its event log, so this file must fold the event
 * shapes real logs already hold. Each data type below is derived from its
 * WRITER — the `record(...)`/`emit(...)` sites of the system that produced
 * those logs — never from an observed sample (design §6's derive-from-the-
 * writer rule). Kinds and fields the current system no longer writes are
 * kept and marked historical: a reader that chokes on a shape it used to
 * write is a migration nobody asked for. The exceptions are a form translated as
 * the log is read (`events.ts`), since nothing behind that sees it, and a field
 * that nothing reads any more.
 *
 * ── IDENTITY (design §3, corrected 2026-08-18) ──
 *
 * `name` is THE identity: set at launch, carried on events, what every
 * lookup keys on. `role` is a shared CATEGORY, not an identity — two workers
 * both have role 'worker', and nothing may assume one agent per role.
 * Protocol-level since 2026-08-18: ruled into `docs/history/2-core-redesign/spec.md` §1.
 *
 * What this file cannot enforce, and what does: nothing here checks that an
 * event's data matches its kind — the store is untyped. The resolution
 * conformance suite and each module's own suite are the enforcement; this
 * file is the shared language they enforce in.
 */

import type { StoredEvent, Time } from '../../es/index.ts'

// ── Identity and roles ───────────────────────────────────────────

/** THE identity. `builder`, `architect`, `sensei` — one per agent, unique in
 *  the roster. */
export type AgentName = string

/** A shared category — never an identity. Several agents may hold one role.
 *  'librarian' is the headless consolidation role; real logs carry it on
 *  `headless-completed` and `memory` events (data compatibility). */
export type AgentRole = 'sensei' | 'worker' | 'user' | 'peer' | 'librarian'

// ── Streams ──────────────────────────────────────────────────────

export const SYSTEM_STREAM = 'system'
export const TRIGGERS_STREAM = 'triggers'
export const PLAYBOOKS_STREAM = 'playbooks'
export const MEMORY_STREAM = 'memory'

/** ── THE RECORDING RULE for agent speech (RULED at task 116, from the
 *  2026-08-20 stream audit) ── A `send` records to the task it names, and
 *  otherwise to an AGENT'S stream: the recipient's, or the speaker's when it
 *  goes to the orchestrator. The task is never inferred from what an agent
 *  happens to hold: the audit showed that guess to be wrong at scale. What a
 *  human writes through a bridge NEVER task-files — humans never mean a task
 *  implicitly. `comment` is the durable task-writing verb. Recipients don't
 *  depend on the stream. */
export function taskStream(taskId: number): string {
  return `task-${taskId}`
}
export function agentStream(agent: AgentName): string {
  return `agent-${agent}`
}
/** A TASK'S NUMBER IS A NUMBER (ruled 2026-12-29), here and in every field, and
 *  its stream is `task-12`, without zeros in front. A stream with anything else
 *  after `task-` is no task's. */
export function taskIdFromStream(stream: string): number | undefined {
  const digits = /^task-(\d+)$/.exec(stream)?.[1]
  return digits === undefined ? undefined : Number(digits)
}
export function agentFromStream(stream: string): AgentName | undefined {
  return stream.startsWith('agent-') ? stream.slice(6) : undefined
}

// ── Task vocabulary ──────────────────────────────────────────────

export type TaskStatus = 'todo' | 'in-progress' | 'waiting' | 'done' | 'cancelled'

/** WHOM a parked task waits for. Required on entry to `waiting` — a task cannot
 *  be parked on nobody (ruled 2026-08-14). Events until 2026-12-27 also say
 *  `sensei`. It is kept and shown as it stands, and no rule looks for it. */
export type WaitingFor = 'human' | 'external'

// ── Delivery evidence vocabulary ─────────────────────────────────

/**
 * How an event reached its agent. Records what infra HANDED OVER, not what
 * the agent demonstrably read. 'heartbeat' is historical only (its writer,
 * the stall watchdog, is deleted) — it stays because logs contain it.
 */
export type DeliveredVia = 'wake' | 'piggyback' | 'heartbeat' | 'fetch'

/** What removed an event from pending. 'auto-clear' is historical only —
 *  logs contain it; nothing writes it. */
export type ClearedBy = 'ack' | 'auto-clear'

// ── Event data shapes, by kind ───────────────────────────────────
// Derived from the writers. Optional fields are optional because real logs
// hold events without them — not as API looseness.

/** The task is there, in `todo`. Whose it is, a `task-handed` says. */
export type TaskCreatedData = {
  title: string
  description: string
  /** Historical, format 1 only: the agent the task was meant for, or any other
   *  word (`tasks.ts` has how it is read). */
  queue?: string
  playbook?: string
  actor?: string
}

/** The state of a task and, while it waits, whom it waits for, why and until
 *  when. Written on every change of any of these: when only the park changes,
 *  `from` and `to` are both `waiting`. */
export type TaskStatusData = {
  from: TaskStatus
  to: TaskStatus
  actor?: string
  actorRole?: string
  waitingFor?: WaitingFor
  waitingNote?: string
  /** The time to come back to it: a `task-due` says that it came. Absent means
   *  none was chosen for THIS transition. */
  waitingUntil?: Time
}

/** The time set for a waiting task has come. Written by the supervisor, once
 *  for each time. It changes nothing about the task. */
export type TaskDueData = {
  /** The time that came. If the task is parked again at that moment, it has
   *  another one by now, which this event doesn't report. */
  waitingUntil: Time
}

/** The task's owner, and the only event that sets it: written when the task is
 *  assigned, handed back, or left with nobody. Not when a parked task waits for
 *  someone else now: that is a `task-status`. */
export type TaskHandedData = {
  /** Who has it now: a worker or the orchestrator. Absent: nobody. */
  agent?: AgentName
  /** Who had it. Every decision fills it in when somebody had the task; it is
   *  never taken from a request body. Always absent on a translated event,
   *  since older events don't say it. */
  previousAgent?: AgentName
  /** On a hand-back: the worker's report, finished or not, and what the
   *  task needs. */
  note?: string
  /** Only on a translated event that changed both at once. */
  description?: string
  actor?: string
}

/** What the task says: only the fields that changed. None only in a few old
 *  events that changed nothing. */
export type TaskUpdatedData = {
  title?: string
  description?: string
  /** `null`: it has no playbook any more. */
  playbook?: string | null
  actor?: string
}

export type TaskCommentData = {
  agent: AgentName
  role: AgentRole
  text: string
}

/** ── The subscriber pair (A-SUB, ruled 2026-08-18) ── a subscription is a
 *  ROUTING RULE recorded as data: it maps the task's events into the
 *  subscriber's one usual mailbox. These two are the only events that change
 *  who is subscribed (ruled 2026-12-27; `tasks.ts` has format 1's exception).
 *  `actor` records who caused it: `infra` when it is part of creating or
 *  assigning a task, an agent name when it was asked for. The taskId is the
 *  stream's. */
export type TaskSubscribedData = {
  /** The subscriber — always a mailbox-holder (roster agent). */
  agent: AgentName
  actor: string
  /** Admission flag: set when it was asked for, and then it is the subscriber's
   *  mail, who would otherwise hear about a task it knows nothing of. Absent
   *  when Jean wrote it, and in format 1. */
  queued?: true
}

/** History: the agent isn't told. */
export type TaskUnsubscribedData = {
  agent: AgentName
  actor: string
}

/** What somebody wrote to an agent: an agent, a human through a bridge, the
 *  command line, another dojo. */
export type SendData = {
  /** The addressee. Absent only on a translated `reply`, which doesn't say who
   *  held the seat: it goes to the orchestrator. */
  agent?: AgentName
  /** The writer, or a reserved name (`agents.ts`): `infra`, `api` or `cli`. */
  from: AgentName
  text: string
  /** When the human actually sent it — bridge bursts otherwise collapse onto one
   *  record-time. */
  sentAt?: Time
  /** Source surface's own monotonic id, so sequence survives delivery. */
  sourceId?: string
  /** Synchronous adapter handover happened (peers/bridge/triggers). Absent on
   *  queued sends. */
  delivered?: boolean
  /** THE ADMISSION FLAG: the write site decides, the fold applies. Its absence
   *  keeps every historical send out of pending on replay. */
  queued?: true
  attachments?: string[]
  senderRole?: Extract<AgentRole, 'peer'>
  peerDescription?: string
}

export type AgentIdleData = {
  agent: AgentName
  role: AgentRole | 'unknown'
  /** Stale-session diagnostics, written when a stop hook posts for a session
   *  that is no longer current. */
  stale?: boolean
  hookSessionId?: string
  currentSessionId?: string
  disconnected?: boolean
}

export type RegisterData = {
  /** THE SUBJECT — who arrived. Neither author (arriving is not acting,
   *  R15) nor addressee: the record is mail to the orchestrator and about
   *  this agent, and the resolution row excludes it by name. */
  agent: AgentName
  role: AgentRole
  idle: boolean
  sessionId?: string
  /** The admission flag (task 139): set by the write site on an ADMITTED
   *  session, never on a `replace` (a same-session reconnect: the seat
   *  never changed hands and no disconnect preceded it). Absent on every
   *  record written before 139 — history, and it stays history on replay. */
  queued?: true
}

export type DisconnectData = {
  agent: AgentName
}

export type AckData = {
  eventIds: number[]
  /** Historical: infra-generated auto-clear-on-reply. */
  auto?: 'reply'
  /** Delivery ledger keyed by acked event id. THE READING RULE: one event can
   *  have several acks; the FIRST in log order carries the delivery mark. */
  ledger?: Record<string, { deliveredVia?: DeliveredVia; clearedBy: ClearedBy }>
  /** ── The attributed form (A2 amendment, additive) ── the rewrite's writer
   *  fills these three alongside `eventIds`, so an old fold reads a new
   *  record correctly during a fallback window while the new fold clears
   *  per-pair (spec §2, P6). THE THREE TRAVEL TOGETHER — `caller` present
   *  implies `pairs` and `cleared` present (optional independently only
   *  because TS cannot say all-or-none additively; the conformance suite
   *  holds it). A record with no `caller` is historical: it clears every
   *  pair of `eventIds` on replay — refusing that would resurrect months of
   *  cleared mail. The fold replays `caller`+`cleared`, never `pairs`
   *  (which is verbatim audit data including misses). */
  caller?: AgentName
  pairs?: { id: number; code: string }[]
  cleared?: { eventId: number; deliveredVia?: DeliveredVia }[]
}

/** Historical: what an agent received is in `activity.jsonl` now
 *  (`activity.ts`), since nothing is computed from it. */
export type NudgeData = {
  pendingCount: number
  /** @deprecated historical — pre-transition watchdog. */
  forced?: boolean
  /** @deprecated historical — pre-transition blocking path. */
  blocking?: boolean
}

export type StartData = {
  port: number
}

export type PermissionRequestData = {
  agent: AgentName
  tool: string
  input: Record<string, unknown>
}

/** The daily list. `agent` is deliberately absent from this shape — the
 *  addressee lives in `to`, because data.agent reads as the SPEAKER. It holds
 *  the numbers and nothing else: how a task stands is `list_tasks`' answer. */
export type TaskReminderData = {
  to: AgentName | string
  /** The tasks on the list when it was written. Absent in format 1. */
  taskIds?: readonly number[]
  /** Admission flag; absent on pre-050 bookkeeping events. */
  queued?: true
}

export type GreetData = {
  /** THE RECIPIENT, named in the record. A greet is ordinary mail (task
   *  133), so the event must say who it is for — the same reason
   *  `agent-probe` names its subject: a record that cannot say what it was
   *  about leaves the class diagnosable only at a watched terminal. */
  agent: AgentName
  /** Queued like any other mail; never a direct push. */
  queued?: boolean
}

export type AgentProbeData = {
  agent: AgentName
  /** Whole minutes that have passed: 30 until it is 31. */
  quietMinutes: number
  /** WHICH QUESTION (task 132). The two probes are different asks — mid-work
   *  silence, and nothing-held silence — and a recipient that cannot tell
   *  them apart cannot answer either. Optional in the type because the log is
   *  permanent: every probe written before 2026-08-25 lacks it, and a reader
   *  must not have to pretend otherwise. New records always carry it. */
  probeKind?: 'stuck' | 'idle'
  /** The in-progress claims a STUCK probe is about; absent on an idle one,
   *  which has none by construction. Same reason as `nudge`'s recipient
   *  (task 127, law d): a record that cannot say what it was about leaves
   *  the class diagnosable only at a watched terminal. */
  taskIds?: readonly number[]
  queued?: true
}

/** What the orchestrator hears about a worker that has a task in progress. */
export type WorkerStatusData = {
  agent: AgentName
  /** `up-but-stuck` and `down` are one report, and differ in whether the agent
   *  was connected. `recovered`: a call after an `up-but-stuck`. */
  status: 'down' | 'up-but-stuck' | 'recovered'
  /** As in `agent-probe`. Absent in format 1, and on a `recovered`. */
  quietMinutes?: number
  /** The tasks it had in progress. The same. */
  taskIds?: readonly number[]
  queued?: true
}

export type TriggerKind = 'agent' | 'headless'

export type TriggerCreatedData = {
  id: string
  cron?: string
  at?: Time
  agent: string
  prompt: string
  actor: string
  kind?: TriggerKind
  model?: string
  retries?: number
  metadata?: Record<string, unknown>
}

export type TriggerUpdatedData = {
  id: string
  agent?: string
  prompt?: string
  status?: 'active' | 'disabled'
  metadata?: Record<string, unknown>
}

export type TriggerRemovedData = {
  id: string
}

export type TriggerFiredData = {
  triggerId: string
  agent: string
  prompt: string
  kind?: TriggerKind
}

export type HeadlessCompletedData = {
  triggerId: string
  role: AgentRole
  exitCode: number
  durationMs: number
  timedOut: boolean
  stderrTail?: string
  sessionId?: string
  costUsd?: number
  totalTokens?: number
  model?: string
  attempt?: number
  probeLatencyMs?: number
  probeFailed?: boolean
  streamPath?: string
}

/** An older one also has a `scope`, which nothing reads. */
export type MemoryData = {
  agent: AgentName
  role: AgentRole
  text: string
  taskId?: number
}

export type WikiConsolidatedData = {
  pagesCreated?: number
  pagesUpdated?: number
  corrections?: number
  tasksDistilled?: number
  eventsProcessed?: number
  rawFilesProcessed?: number
  anomalies?: string[]
  /** THE ADMISSION FLAG (task 119 — the kind became MAIL mid-history):
   *  the consolidation summary routes to the orchestrator, whose message asks
   *  it to settle the `anomalies` or ask the human. Absent on every historical
   *  record (bookkeeping era) so replay resurrects nothing. */
  queued?: true
}

export type PlaybookCreatedData = {
  id: string
  content: string
  hash: string
}

export type PlaybookUpdatedData = {
  id: string
  content: string
  hash: string
  prevHash: string
}

export type PlaybookRemovedData = {
  id: string
  lastHash: string
}

// ── The kind census ──────────────────────────────────────────────

/**
 * Every kind a real dojo log holds once it is read in the current format
 * (`events.ts`), mapped to its data shape. This is the closed census as of the rewrite (main, at the rewrite decision of 2026-08-18); a NEW kind enters here
 * only together with its resolution declaration (spec §4: "a new kind must
 * declare its resolution before it can be emitted").
 */
export type KindDataMap = {
  'task-created': TaskCreatedData
  'task-status': TaskStatusData
  'task-handed': TaskHandedData
  'task-updated': TaskUpdatedData
  'task-comment': TaskCommentData
  'task-due': TaskDueData
  'task-subscribed': TaskSubscribedData
  'task-unsubscribed': TaskUnsubscribedData
  'task-reminder': TaskReminderData
  send: SendData
  register: RegisterData
  disconnect: DisconnectData
  'agent-idle': AgentIdleData
  'agent-probe': AgentProbeData
  greet: GreetData
  'worker-status': WorkerStatusData
  ack: AckData
  nudge: NudgeData
  start: StartData
  'permission-request': PermissionRequestData
  'trigger-created': TriggerCreatedData
  'trigger-updated': TriggerUpdatedData
  'trigger-removed': TriggerRemovedData
  'trigger-fired': TriggerFiredData
  'headless-completed': HeadlessCompletedData
  memory: MemoryData
  'wiki-consolidated': WikiConsolidatedData
  'playbook-created': PlaybookCreatedData
  'playbook-updated': PlaybookUpdatedData
  'playbook-removed': PlaybookRemovedData
}

export type KnownKind = keyof KindDataMap

/** The envelope is the store's (`es/`): { id, ts, type, stream, data }. The
 *  domain speaks StoredEvent; the store engine behind it is infrastructure. */
export type { StoredEvent, Time }
