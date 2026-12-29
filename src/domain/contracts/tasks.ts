/**
 * The tasks contract — states, gates, parking, owner, subscribers, staleness
 * (design §3/§4; canon Task flow 7–10 as requirement input).
 *
 * ── THE STATES (ruled 2026-12-27) ──
 *
 * `todo`, `in-progress` and `waiting` are open, `done` and `cancelled` closed.
 * There is no status for a task that is assigned and not started: its owner
 * says it. What may follow what:
 *
 *   an open task     → any other status
 *   a closed task    → `todo` or `in-progress`: it can only be opened again
 *   the same status  → refused, except `waiting → waiting`, which changes the
 *                      park
 *
 * Two of them need something: `in-progress` an owner (`owner-required`), and
 * `waiting` whom it waits for (`waiting-for-required`). Nothing else is checked,
 * and there is no undo: a move made by mistake is corrected by another one.
 *
 * ONLY THE ORCHESTRATOR CHANGES THE STATUS, or the human in a terminal, and each
 * time the CURRENT ONE IS NAMED, as `from`. If the task is in another one,
 * nothing is written, and the refusal (`not-in-that-status`) says
 * how it stands. So nobody moves a task by an outdated memory of it, and of two
 * callers at once only the first gets through. `from` has no default: a caller
 * that leaves it out is refused by the shell's grammar. It doesn't notice a park
 * that was changed meanwhile, since the status is the same (accepted).
 *
 * ── PARKING (canon 7/9, ruled 2026-08-14) ──
 *
 * `waitingFor: human | external` is REQUIRED on entry to `waiting` — a task
 * cannot be parked on nobody, and `waiting` means that nobody in the dojo can
 * go on. What the orchestrator can move is its own, in progress. `waitingUntil` is
 * a time to come back to it, whomever it waits for: a `task-due` tells the
 * orchestrator that it came, and until then the task is left out of the daily
 * list (`supervisor.ts`). That event counts only for the time it names
 * (`waitingUntilReported`) and changes nothing else, not even the status.
 * Park fields are CLEAR-OR-REPLACE, never sticky: every `task-status` to
 * `waiting` sets exactly what this park chose (an absent time on this park must
 * not inherit one from an earlier park), and LEAVING `waiting` clears all the
 * park fields, or a moving task would still say whom it waits for.
 *
 * CHANGING A PARK (canon 8) is parking again, `waiting → waiting`. It replaces
 * EVERY park field: a note left from the previous park describes an answered
 * question. Infra accepts ANY such change (no cycle guard — infra cannot see
 * whether new information arrived; anti-ping-pong is orchestrator judgement).
 *
 * ── ACTOR GATES (canon 7; 042's lesson) ──
 *
 * A worker drives no status change at all. The one thing it can change is the
 * owner of its own task, by HANDING IT BACK (`decideHandBack`, ruled
 * 2026-12-27). Creating, assigning, updating and subscribing are refused to the
 * `worker` role as well, at every door and not only at the status one: a rule
 * about who may move a task that holds at one door of five is not a rule. A
 * hand-back by anyone but the owner is refused as `not-the-owner`, which says
 * who has the task. Role resolution precedence (extracted with its reasoning):
 * the live registry's role wins; an unregistered caller's CLAIMED role counts
 * only when it claims `worker` — so a worker cannot escape its restriction by
 * omitting its role, and nobody acquires the orchestrator's powers by asserting
 * them. A caller with NO resolvable role is ungated deliberately: that is the
 * human's own tooling (`jean task …`), and the human is not gated by infra.
 *
 * ── CREATION, OWNER, STATE (ruled 2026-12-27) ──
 *
 * Three facts, each with its own event, and no event says another's:
 *
 *   task-created   → the task is there, in `todo`. It names no agent
 *   task-handed    → who the task is with: its OWNER, also the first time,
 *                    or nobody
 *   task-status    → its state
 *
 * The owner is a worker or the orchestrator: one at a time, never the human. It
 * is STORED, as the last `task-handed` says, and a task that was never handed
 * to anyone has none.
 *
 * OWNER AND STATE NEVER CHANGE EACH OTHER. Assigning a task writes no
 * `task-status`, whatever its state, and no change of status touches the owner.
 *
 * `in-progress` NEEDS AN OWNER, since it means that the owner is working on the
 * task. Only in `todo` can a task lose its owner again (`owner: null`), when it
 * goes back to the backlog; in any other state that is refused (`not-in-todo`).
 *
 * ONLY AN AGENT THAT HAS CONNECTED can become the owner. Any other name is
 * refused (`not-an-agent`): a typo, a human, an agent that has no mailbox yet.
 *
 * WHO ACTS NEXT is the owner while the task is in progress. In every other
 * state the orchestrator looks after it, whoever owns it. `waitingFor` is yet
 * another fact, the escalation level: who can DECIDE.
 *
 * ── CHANGING HANDS ──
 *
 * Two words, one per move: a worker HANDS BACK, the orchestrator ASSIGNS. Both
 * write a `task-handed`: who has the task now, who had it, and the note. Both
 * are the same in every state, a closed one too.
 *
 * UP: a worker hands its task back when it is finished, or when an answer alone
 * wouldn't get it further. The status stays, so a task in progress is now in
 * progress with the orchestrator, which is asked about it like any owner that
 * goes quiet. The worker's report is the `note`. Asking a question moves nothing:
 * the task stays with the worker, whether it can go on meanwhile or not.
 *
 * DOWN: the orchestrator ASSIGNS the task, to an agent or to itself
 * (`decideAssign`). A task in progress goes on with the new owner at once; one
 * in `todo` is next for it.
 *
 * NOTHING ELSE CHANGES THE OWNER, and a message changes nothing about a task.
 *
 * ── SUBSCRIPTIONS (A-SUB, ruled 2026-08-18; how they change, 2026-12-27) ──
 *
 * A task carries a SUBSCRIBER SET: the participant set spec §4's task row
 * always meant ("everyone involved"). The three constraints, all structural:
 * (1) TASKS NEVER HOLD MAIL — pairs are (agent, event) only; a subscription
 * is a routing rule mapping the task's events into agent mailboxes; (2)
 * subscribers receive task events in their ONE usual mailbox — subscription
 * changes what lands, never where; (3) SUBSCRIBER ⊆ MAILBOX-HOLDERS,
 * enforced at BOTH gates (codex pass, 092): `decideSubscribe` refuses a
 * non-roster name, AND the fold drops a well-shaped subscription event
 * naming one — the law survives a rogue or buggy writer, not just a polite
 * caller. That double gate is what makes never-invent-an-acker hold by
 * construction.
 *
 * ONLY TWO EVENTS CHANGE THE SET: `task-subscribed` and `task-unsubscribed`, in
 * every case, so the set is a plain projection of them. No other event changes
 * it, and none is read differently because of its neighbours.
 *
 *   a task is created        → the orchestrator in
 *   a task gets an owner     → that one in, unless it is already
 *   the orchestrator asks    → any other agent in or out
 *
 * NOBODY IS EVER UNSUBSCRIBED AUTOMATICALLY. A previous owner goes on hearing
 * about the task, unless the orchestrator unsubscribes it. Commenting does NOT
 * subscribe either (too much noise by default — the explicit operation exists;
 * playbooks make conventions).
 *
 * THE OWNER CAN'T BE UNSUBSCRIBED (`is-the-owner`). It hears only by being
 * subscribed, so it would miss that the task went to someone else and keep
 * working on it.
 *
 * SUBSCRIBE FIRST. A decision answers with its events in the order they are
 * written, one after the other, and the `task-subscribed` stands before the
 * event it is needed for:
 *
 *   creating        task-subscribed, task-created
 *   a new owner     task-subscribed, task-handed
 *
 * A crash in between leaves somebody subscribed too much and nothing else
 * done, and repeating the command puts it right. The other order could leave an
 * agent with a task it hears nothing about. So a subscription can come BEFORE
 * its task exists: the fold keeps it, and the task has it once it is created. It
 * makes no task, so `nextTaskId` gives the same number again. By hand, an
 * unknown task is refused.
 *
 * PROVENANCE TOLERANCE (ruled 097): typed tolerance at the fold governs
 * EFFECT-DETERMINING fields only — a subscription event with a malformed
 * `agent` folds to nothing, but a valid agent with a MISSING `actor` still
 * subscribes: a log with imperfect provenance is still a log of what
 * happened, and dropping real mail routing over missing bookkeeping would
 * under-deliver. The writer's obligation (actor is required in the
 * vocabulary) is unchanged; the fold tolerates history.
 *
 * ── ONE LOCK FOR CHANGES ──
 *
 * A command here, from reading how the task stands to the fold of its last
 * event, is one step under one lock for all tasks. The rules above rest on that:
 * two tasks created at the same moment would otherwise get one number, two
 * callers with the right `from` would both get through, and a task could lose its
 * owner while it is put in progress. Nothing else takes the lock, comments and
 * messages included. The shell's own tests hold it.
 *
 * ── STALENESS (surfacing only) ──
 *
 * An `in-progress` task with no stream activity for the configured bound is
 * flagged stale. SURFACING ONLY, never auto-demotion: statuses are
 * orchestrator-owned and single-writer; infra informs, it does not obligate.
 *
 * ── DATA COMPATIBILITY ──
 *
 * The fold takes every `task-status` as it is, also a move that no decision
 * would allow. `assigned`, a status until 2026-12-27, is `todo`. Format 1's
 * `task-blocked`, `task-reverted`, and its `task-updated` that names an agent
 * never reach it: they are translated as the log is read (`events.ts`).
 * A duplicate `task-created` for an existing id is ignored — FIRST WINS
 * (ruled, task 083): the old fold appended a second board entry under the
 * same id, an accident left behind; logs are permanent and a replay must
 * not double a task.
 *
 * FORMAT 1 KEEPS TWO RULES OF ITS OWN, by the number on the event itself:
 *
 *  - THE QUEUE. Its `task-created` names a `queue`, and an agent named there is
 *    the owner. Q-1 (ruled 2026-08-18): NEVER INVENT AN OWNER. A queue that is
 *    no roster member ('someday', 'backlog') leaves the task without one, so no
 *    pairs accumulate for a mailbox nobody can read. The fold consults the
 *    injected `isRosterMember` for this, current as of the creation.
 *  - THE SUBSCRIBERS. Logs from before 2026-08-20 hold no subscription events,
 *    so a creation subscribes the queue's agent and the orchestrator, and a
 *    `task-handed` the agent it names.
 *
 * What the types cannot enforce, and what does: what may follow what, the
 * gates' precedence, clear-or-replace, the order of the events, a subscription
 * before its task, the moment of an event, the previous owners, and staleness
 * arithmetic are held by `tasks.conformance.test.ts`.
 */

import type {
  AgentName,
  AgentRole,
  StoredEvent,
  TaskCreatedData,
  TaskHandedData,
  TaskStatus,
  TaskStatusData,
  TaskSubscribedData,
  TaskUnsubscribedData,
  TaskUpdatedData,
  Time,
  WaitingFor,
} from './vocabulary.ts'

export type { TaskStatus, WaitingFor }

export type Task = {
  id: number
  title: string
  description: string
  status: TaskStatus
  playbook?: string
  /** Who the task is with. Absent: nobody. */
  owner?: AgentName
  /** Everyone else who has owned it, also one whom format 1 names only as its
   *  queue. Each once, in the order they first got it. Owning it doesn't say that
   *  they worked on it: it may never have been in progress with them. */
  previousOwners: readonly AgentName[]
  createdAt: Time
  updatedAt: Time
  waitingFor?: WaitingFor
  waitingNote?: string
  waitingUntil?: Time
  /** A `task-due` for this `waitingUntil` is in the log. Every new park starts
   *  without it. */
  waitingUntilReported?: true
  /** When the task came into its status. Changing a park doesn't move it. */
  statusSince: Time
  /** When one of the task's own events was last written: created, handed, a new
   *  status or park, updated, commented on, its time come. By anybody. A
   *  message that names the task, a reminder and a change of its subscribers
   *  don't count. */
  lastEventAt: Time
}

/** How a task stood right after one of its events. `waitingFor` only while it
 *  waited. */
export type TaskMoment = { status: TaskStatus; owner: AgentName | undefined; waitingFor?: WaitingFor }

/** Opaque — constructed by `initial()`, evolved by `fold`. Holds the board, the
 *  subscriptions, also of a task that doesn't exist yet, and the moments. */
export type TasksState = { readonly __tasksState: true }

// ── Commands and decisions ───────────────────────────────────────

/** Who is who right now, injected by the composer like every fact about
 *  agents. */
export type Roles = {
  /** Undefined when no orchestrator is on record. */
  orchestrator: AgentName | undefined
  /** A worker by the name's CURRENT role, and not the orchestrator. Not the
   *  roster's "ever registered", which keeps the mailbox of a name that is a
   *  human's by now. */
  isWorker: (name: AgentName) => boolean
}

/** A worker at a door that is the orchestrator's: every change to a task except
 *  handing back its own. */
export type WorkerForbidden = {
  kind: 'worker-forbidden'
  act: 'create' | 'assign' | 'status' | 'update' | 'subscribe' | 'unsubscribe'
}

/** How a task stands, for a refusal that has to say it. */
export type Standing = { status: TaskStatus; statusSince: Time; owner: AgentName | undefined }

/** Why a status change was refused — typed, so the adapter's 400s are
 *  renames of domain refusals, never judgements of its own. */
export type StatusRefusal =
  | { kind: 'unknown-task' }
  | WorkerForbidden
  /** `from` isn't the task's status. */
  | ({ kind: 'not-in-that-status'; from: TaskStatus } & Standing)
  /** From a closed status to anything but `todo` and `in-progress`. */
  | { kind: 'only-reopen'; from: TaskStatus; to: TaskStatus }
  /** The status it is in already, unless that is `waiting`. */
  | { kind: 'same-status'; status: TaskStatus }
  | { kind: 'waiting-for-required' }
  /** `in-progress` for a task that is nobody's: assign it first. */
  | { kind: 'owner-required' }
  | { kind: 'unreadable-time'; waitingUntil: string }

export type StatusCommand = {
  taskId: number
  /** The status the caller believes the task is in. */
  from: TaskStatus
  to: TaskStatus
  actor: string
  /** The role the caller CLAIMS. Resolution against the registered role is
   *  the contract's (`resolveActorRole`); pass the resolved value here. */
  actorRole?: AgentRole
  waitingFor?: WaitingFor
  waitingNote?: string
  waitingUntil?: Time
}

/** One event of a decision. `data` is exactly what the shell appends as
 *  the event's payload — typed by the vocabulary, so the adapter renames and
 *  never invents. */
export type TaskEvent =
  | { type: 'task-subscribed'; data: TaskSubscribedData }
  | { type: 'task-created'; data: TaskCreatedData }
  | { type: 'task-handed'; data: TaskHandedData }
  | { type: 'task-status'; data: TaskStatusData }
  | { type: 'task-updated'; data: TaskUpdatedData }

/** By its id, the file's name without `.md`. */
export type UnknownPlaybook = { kind: 'unknown-playbook'; playbook: string }

/** `task-subscribed` for the orchestrator, `task-created`. */
export type CreateDecision =
  | { ok: true; events: readonly TaskEvent[] }
  | { ok: false; refusal: WorkerForbidden | UnknownPlaybook }

/** One `task-status`. */
export type StatusDecision = { ok: true; events: readonly TaskEvent[] } | { ok: false; refusal: StatusRefusal }

export type HandBackCommand = {
  taskId: number
  /** The worker's report: what it did, and what should happen next, for
   *  example that the task can be closed. Required. */
  note: string
  actor: string
  actorRole?: AgentRole
}

/** One `task-handed` to the orchestrator, with the note. The status doesn't
 *  change, and the worker stays subscribed. */
export type HandBackDecision =
  | { ok: true; events: readonly TaskEvent[] }
  | {
      ok: false
      refusal:
        | { kind: 'unknown-task' }
        /** Anyone but the worker that owns the task. Names the owner, so the
         *  caller learns who has it; undefined says nobody does yet. */
        | { kind: 'not-the-owner'; owner: AgentName | undefined }
        /** Nobody to hand it to: no orchestrator has ever connected. */
        | { kind: 'no-orchestrator' }
    }

/** The orchestrator assigns a task, to an agent or to itself, or leaves it with
 *  nobody. */
export type AssignCommand = {
  taskId: number
  /** `null`: nobody, only in `todo`. */
  owner: AgentName | null
  actor: string
  actorRole?: AgentRole
}

/** The name is neither a worker nor the orchestrator: a typo, a human, a
 *  peer, or an agent that has never connected. */
export type NotAnAgent = { kind: 'not-an-agent'; name: string }

/** `task-subscribed`, unless the new owner is subscribed or there is none, then
 *  `task-handed`. No events when it is the owner already. */
export type AssignDecision =
  | { ok: true; events: readonly TaskEvent[] }
  | {
      ok: false
      refusal:
        | WorkerForbidden
        | NotAnAgent
        | { kind: 'unknown-task' }
        /** Taking the owner away from a task that isn't in `todo`. */
        | { kind: 'not-in-todo'; status: TaskStatus }
    }

/** What the task says: at least one of the three. */
export type UpdateCommand = {
  taskId: number
  title?: string
  description?: string
  /** `null`: no playbook. */
  playbook?: string | null
  actor: string
  actorRole?: AgentRole
}

/** One `task-updated` with the fields that really change, none if nothing
 *  does. */
export type UpdateDecision =
  | { ok: true; events: readonly TaskEvent[] }
  | {
      ok: false
      refusal: WorkerForbidden | { kind: 'unknown-task' } | UnknownPlaybook
    }

// ── Subscriptions (A-SUB) ────────────────────────────────────────

export type SubscribeRefusal =
  | WorkerForbidden
  | { kind: 'unknown-task' }
  /** Constraint 3, type-level: only mailbox-holders subscribe. */
  | { kind: 'not-a-mailbox-holder'; name: string }
  /** Refused so the shell never appends a no-op event. */
  | { kind: 'already-subscribed' }

export type UnsubscribeRefusal =
  | WorkerForbidden
  | { kind: 'unknown-task' }
  | { kind: 'is-the-owner'; owner: AgentName }
  | { kind: 'not-subscribed' }

export type SubscribeDecision = { ok: true; data: TaskSubscribedData } | { ok: false; refusal: SubscribeRefusal }

export type UnsubscribeDecision = { ok: true; data: TaskUnsubscribedData } | { ok: false; refusal: UnsubscribeRefusal }

// ── The contract ─────────────────────────────────────────────────

/** `export const tasks: TasksContract` — src/domain/tasks/ (task D3). */
export type TasksContract = {
  initial: () => TasksState
  /** Fold one event: task kinds evolve the board and (A-SUB) the
   *  subscription sets. `isRosterMember` is the injected roster
   *  fact: format 1's queue (Q-1) and a subscription both consult it.
   *  `orchestratorAt` is the seat current AS OF the event (injected like every
   *  fold fact), and only format 1 needs it: its creation subscribes the
   *  orchestrator. `undefined` is
   *  MEANINGFUL: no seat on record at that instant (the between-boot
   *  state) — owner-only subscription, never a fallback; a composer that
   *  HAS a seat and omits it violates R10 (ruled 097). The parameter
   *  stays optional to carry that meaning. */
  fold: (
    state: TasksState,
    event: StoredEvent,
    isRosterMember: (name: AgentName) => boolean,
    orchestratorAt?: AgentName,
  ) => TasksState

  // The four subscription members are OPTIONAL exactly one round — the
  // member-level red-by-absence: the conformance suite asserts their
  // presence (red against the pre-subscriber implementation, naming the
  // D-side), and the subscriber D-task makes them required.
  /** The task's subscriber set — THE definition of "involved" the shell
   *  injects into resolution's context. Empty for unknown tasks.
   *  Indirectly-visible state: nothing else returns it. */
  subscribersOf?: (state: TasksState, taskId: number) => readonly AgentName[]

  decideSubscribe?: (
    state: TasksState,
    cmd: { taskId: number; agent: AgentName; actor: string; actorRole?: AgentRole },
    isRosterMember: (name: AgentName) => boolean,
  ) => SubscribeDecision

  decideUnsubscribe?: (
    state: TasksState,
    cmd: { taskId: number; agent: AgentName; actor: string; actorRole?: AgentRole },
  ) => UnsubscribeDecision

  all: (state: TasksState) => readonly Task[]
  taskOf: (state: TasksState, id: number) => Task | undefined

  /** For the message made from the event (`messages.ts`): a `task-handed`
   *  and a `task-due` don't hold the status, nor a `task-status` the owner. The
   *  fold keeps both for these three kinds, so the answer is the same whenever it
   *  is asked, also after a restart. `undefined` for any other event. */
  momentOf: (state: TasksState, eventId: number) => TaskMoment | undefined

  /** ── THE QUESTIONS THIS CONTRACT DELIBERATELY DOES NOT ANSWER ──
   *
   *  "What is this agent working on", "what is planned for it", "what does
   *  it hold parked", and "what waits for this PARTY" are
   *  DIFFERENT QUESTIONS. One member answering several is how a live
   *  probe loop happened (R18) and how a parked task accumulated fifteen
   *  unrelated status reports (R19), so each earns its own name or none.
   *
   *  Exactly one has a consumer today: actively-working, as
   *  `supervisionLoadOf.engagedTaskIds`. Planned-backlog, parked-held and
   *  waits-for-inverse are ABSENT ON PURPOSE — recorded here rather than
   *  minted, because a member with no consumer is a question nobody has
   *  had to justify. A future consumer argues its question's merits
   *  first — the prior is failure, both uses of the member these replaced
   *  having been defects — and then adds the one name it needs. Nobody
   *  re-derives a status filter inline; that is R18's whole lesson. */

  /** The held-work facts the SUPERVISOR'S composer consumes — the pinned
   *  predicate (ruled at task 115, from the shakedown's 31-minute probe
   *  loop), stated once here so no composer re-derives it with its own
   *  status filter (two did, and both inherited the bug).
   *
   *  WHOSE CLAIM IT IS has one answer: the owner's.
   *   - `engagedTaskIds` — the IN-PROGRESS tasks this agent owns.
   *     Non-empty is the only stuck-clock input, and the probe names them.
   *     It is also the disconnected view's MEMBERSHIP fact, independent of
   *     stamp readability. A task in `todo` or `waiting` is left out: nobody
   *     is working on it. Order is the board's.
   *   - `holdsUndone` — owns a task that is in progress or waiting, not one
   *     in `todo`. Suppresses the idle-empty ping only; never starts a
   *     clock.
   *   - `newestStallingClaim` — the disconnected view's floor: the newest
   *     READABLE claim among the tasks in progress, absent when none is.
   *     The composer's floor hierarchy is `lastActivity` (observed — the
   *     strongest evidence) else `newestStallingClaim` else skip the row: a
   *     holder with work in progress but no honest floor from either source
   *     is the corrupt-log corner, and only there is silence the safe
   *     direction.
   */
  supervisionLoadOf: (
    state: TasksState,
    agent: AgentName,
  ) => {
    engagedTaskIds: readonly number[]
    holdsUndone: boolean
    newestStallingClaim?: Time
  }
  /** Sequential — derived from the board, never random. */
  nextTaskId: (state: TasksState) => number

  /** What may follow what, alone. */
  canTransition: (from: TaskStatus, to: TaskStatus) => boolean
  /** The precedence rule: registered role wins; a claimed role counts only
   *  when it claims `worker`; otherwise unresolvable (= ungated: the
   *  human's own tooling). */
  resolveActorRole: (claimed: AgentRole | undefined, registered: AgentRole | undefined) => AgentRole | undefined

  /** With no orchestrator on record, only the `task-created`. */
  decideCreate: (
    data: TaskCreatedData,
    roles: Roles,
    playbookExists: (id: string) => boolean,
    actorRole?: AgentRole,
  ) => CreateDecision
  /** Every check on a status change, in this order: the task, the role, `from`,
   *  what may follow it, whom it waits for or the owner, the time. One in the past
   *  is accepted, and reported at the next tick. */
  decideStatus: (state: TasksState, cmd: StatusCommand) => StatusDecision
  /** The way down, and taking the owner away. */
  decideAssign: (state: TasksState, cmd: AssignCommand, roles: Roles) => AssignDecision
  /** The title, the description and the playbook. */
  decideUpdate: (state: TasksState, cmd: UpdateCommand, playbookExists: (id: string) => boolean) => UpdateDecision
  /** The way up. */
  decideHandBack: (state: TasksState, cmd: HandBackCommand, roles: Roles) => HandBackDecision

  /** Ids of in-progress tasks quiet past the bound. `lastEventAt` is the
   *  caller's per-task activity fact (from its stream), epoch ms; absent
   *  entries fall back to the task's updatedAt. Surfacing only. */
  staleTasks: (
    state: TasksState,
    now: number,
    staleAfterMs: number,
    lastEventAt: (taskId: number) => number | undefined,
  ) => readonly number[]

  /** In-progress count for one agent — the availability half the agents
   *  surface reports as `openTasks`. */
  openTaskCount: (state: TasksState, agent: AgentName) => number
}
