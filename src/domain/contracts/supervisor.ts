/**
 * The supervisor contract — the daily list, the time of a waiting task, and the
 * checks on an agent that goes quiet (spec §4-liveness; design §3 §11; reduced
 * to rules over the log, ruled 2026-12-27).
 *
 * ── WHAT WAS WRITTEN IS READ FROM THE LOG ──
 *
 * `decide(view, config)` is pure and remembers nothing. What was already written
 * is part of the view: when the last list was, when an agent was last asked and
 * which report about it is still open, from the `fold` here, and which times were
 * reported, from the tasks.
 * The one fact that isn't in the log is an agent's last call. So an event that
 * failed to be written is simply decided again on the next tick, and a restart
 * forgets no report.
 *
 * A tick decides and hands its events to the log in one go, and the next one
 * doesn't start before they are written, or it would decide the same again.
 *
 * With no orchestrator on record there is nobody to tell: no list, no time, no
 * report.
 *
 * Every limit here is reached at that very moment, not after it.
 *
 * ── THE DAILY LIST ──
 *
 * One `task-reminder` a day to the orchestrator, for all tasks together. ON IT is
 * every open task that nothing has happened to for `dailyReminderMs`, EXCEPT one
 * in `todo` without an owner, which is for some day, and one whose time hasn't
 * been reported yet, which has a message of its own. The status doesn't matter
 * otherwise: a task in progress that nobody wrote anything about for a day is on
 * it too, whoever works on it. "Happened" is one of the task's own events, by
 * anybody (`lastEventAt` in `tasks.ts`).
 *
 * WHEN: no earlier than `dailyReminderMs` after the last one, by the log, and
 * never while one is unread, so they don't pile up. With nothing on it, none is
 * written, and the next task that belongs on it brings one at once. A
 * `task-reminder` of format 1 was about one task and is no list. So a task is
 * on a list at most two days after it was last touched, if the one before was
 * acknowledged.
 *
 * IT HOLDS THE NUMBERS ONLY. How the tasks stand is `list_tasks`' answer, at the
 * moment it is asked. Acknowledging it means seen for today. Composing it into
 * something for the human is the orchestrator's judgement, not infra's.
 *
 * ── THE TIME OF A WAITING TASK ──
 *
 * A waiting task can have a time, minutes or weeks ahead (`waitingUntil`). At the
 * first tick after it, the orchestrator gets one `task-due`, for each task its
 * own. The status stays, since only the orchestrator changes it. The event is one
 * of the task's own, so a day later the task is on the list if nothing else
 * happened.
 *
 * It is the same for a time that came while the server was down, and for one that
 * had already passed when the task was parked. A time that was replaced, or whose
 * task went on before, is never reported.
 *
 * ── AN AGENT THAT GOES QUIET ──
 *
 * One clock: the time since the agent's last call to the server, whatever the
 * call. It runs only for an agent that owns a task IN PROGRESS
 * (`engagedTaskIds`), and starts no earlier than the moment when the newest of them
 * came to it, or an agent that had nothing to do would be asked about a task that it
 * got a second ago.
 *
 *   quiet for `stuckAfterMs`          the agent is ASKED, with an `agent-probe`
 *   `probeTimeoutMs` after that       the orchestrator is TOLD, with a
 *                                     `worker-status`
 *
 * ASKED ONCE for each silence (ruled 2026-12-29), if it is connected. The mark is the
 * time of its last question in the log, and it counts only if it is later than the
 * start of the clock. So the agent's next call takes it away, and nothing has to be
 * cleared. Any call is an answer. Unread mail plays no part: it can be about
 * anything.
 *
 * TOLD `probeTimeoutMs` after the question, so the agent always has that time to
 * answer, however long it had been quiet. One that isn't connected can't be asked,
 * and is reported after `stuckAfterMs + probeTimeoutMs` of quiet. The report says
 * whether it was connected (`up-but-stuck`) or not (`down`). Once for each silence:
 * while a report is open there is no second one and no question.
 *
 * A REPORT IS OPEN until the agent is back. After `up-but-stuck` that is its next
 * call, which writes a `recovered`. After `down` it is its `register`, the
 * orchestrator's mail already (`resolution.ts`), and so it is after an
 * `up-but-stuck` whose session ended. No other event says it a second time.
 *
 * AFTER A RESTART of the server the clocks start again: with its session for an agent
 * that connects, with the server for one that doesn't, since nobody knows its last call.
 * So a silence that spans it is reported, up to one full limit later. If it had
 * been reported before, the `register` has closed that report, and it is
 * reported again.
 *
 * THE ORCHESTRATOR IS ASKED, AND NOBODY IS TOLD (§0): by the same clock and mark,
 * about its own tasks in progress, after `senseiReminderMs`. It is never the subject of a
 * report, since reports go TO it. ACCEPTED: one that is busy with other things
 * isn't asked, and can forget a task. The daily list catches that. All of this is
 * BY SEAT (the orchestrator's name), not by role: a worker-role record holding
 * the seat is treated the same (task 100).
 *
 * AN IDLE WORKER, with no task in progress or waiting, is pinged after
 * `idlePingAfterMs`, if it is connected and once for each silence. Acknowledging it
 * is the answer. It is never reported, and the orchestrator is never pinged. The ping
 * counts as a question like the other, and a task that comes later starts the clock
 * again.
 *
 * ── UNASSUMED INPUTS, pinned ──
 *
 * Unknown roles in the view are not workers: neither asked nor reported. Facts
 * are the composer's guarantee (R10): this contract does not re-validate them.
 *
 * What the types cannot enforce, and what does: which tasks are on the list and
 * when it comes, that each time is reported once, when an agent is asked and the
 * orchestrator told, that every report closes, what the log says about them, and
 * §0's exclusion are held by `supervisor.conformance.test.ts`.
 */

import type { AgentName, AgentRole, StoredEvent, TaskStatus } from './vocabulary.ts'

export type SupervisedTaskFacts = {
  id: number
  status: TaskStatus
  /** The task's owner. REQUIRED, and undefined only when it has none: a
   *  composer that forgot it would take tasks in `todo` off the list. */
  owner: AgentName | undefined
  /** Epoch ms of the task's `lastEventAt`. */
  lastEventAtMs: number
  /** Epoch ms of the time it waits for. Absent once it was reported
   *  (`waitingUntilReported` in `tasks.ts`). */
  waitingUntilMs?: number
}

export type SupervisedAgentFacts = {
  name: AgentName
  role: AgentRole
  /** Live session present right now. */
  connected: boolean
  /** Epoch ms of the agent's last call. Without a known one, of when its session
   *  CONNECTED (ruled at task 107), or the first tick after a start would read the
   *  whole dojo as dead. That is a floor and never claims that the agent acted: the
   *  NOTIFIER's view keeps the honest blank, since an announcement costs a wake, and
   *  a report an alarm. Absent: neither is known. */
  lastActivityAt?: number
  /** Epoch ms of when the newest of its tasks in progress came to it
   *  (`newestStallingClaim` in `tasks.ts`). The clock starts at the later of the two.
   *  With neither there is nothing honest to measure, and nothing is decided about
   *  the agent. */
  newestClaimAt?: number
  /** Epoch ms of the last question to it (`lastAskedOf`). */
  lastAskedAt?: number
  /** The in-progress tasks this agent OWNS. Non-empty is the ONLY thing that
   *  starts the clock (ruled at task 115, from the live shakedown's 31-minute
   *  probe loop), and the question and the report name them (task 132): nobody
   *  can act on a task they have to guess at. */
  engagedTaskIds: readonly number[]
  /** Owns a task that is in progress or waiting. Only holds back the idle ping.
   *  A task in `todo` doesn't count, or one planned long ago would switch the
   *  ping off for good. */
  holdsUndone: boolean
  /** The open report about it (`openReportOf`). `calledSince`: it has made a real
   *  call since then, not a floor. */
  openReport?: { status: 'up-but-stuck' | 'down'; calledSince: boolean }
}

export type SupervisorView = {
  now: number
  orchestrator: AgentName | undefined
  tasks: readonly SupervisedTaskFacts[]
  agents: readonly SupervisedAgentFacts[]
  /** Epoch ms of the last list (`lastListOf`). Absent: there was none. */
  lastListAtMs?: number
  /** The orchestrator hasn't acknowledged it yet. */
  listUnread: boolean
}

/** Named configuration — every bound injected, none in prose. */
export type SupervisorConfig = {
  /** Both how long nothing has to happen to a task, and how far the lists are
   *  apart. A day. */
  dailyReminderMs: number
  /** How long an agent with a task in progress may be quiet before it is asked. */
  stuckAfterMs: number
  /** How long it has to answer until the orchestrator is told. */
  probeTimeoutMs: number
  /** The orchestrator's own limit for being asked. */
  senseiReminderMs: number
  /** The idle worker's (the ruled default: a day). */
  idlePingAfterMs: number
}

/**
 * A PROBE CARRIES THE QUESTION IT IS ASKING (task 132, ruled 2026-08-24): the
 * recipient has to be able to select the right act on receipt. "You have a task
 * and are silent" and "you have nothing; still there?" are different questions,
 * so the kinds are a union, and only the first names tasks.
 */
export type SupervisorEffect =
  /** The daily list. Never empty, in the board's order. */
  | { kind: 'remind'; to: AgentName; taskIds: readonly number[] }
  /** The time of a waiting task came. */
  | { kind: 'due'; to: AgentName; taskId: number; waitingUntilMs: number }
  | {
      kind: 'probe'
      /** MID-WORK AND SILENT. Its message may name only the acts the recipient
       *  has (`messages.ts`). */
      probeKind: 'stuck'
      agent: AgentName
      quietMs: number
      /** The tasks the recipient OWNS and is asked about. Never empty. */
      engagedTaskIds: readonly number[]
    }
  | {
      kind: 'probe'
      /** NOTHING HELD, NOTHING WAITING. A liveness question and only that;
       *  the act that answers it is an ack. */
      probeKind: 'idle'
      agent: AgentName
      quietMs: number
    }
  | {
      kind: 'report'
      to: AgentName
      subject: AgentName
      status: 'down' | 'up-but-stuck'
      quietMs: number
      /** Its tasks in progress. Never empty. */
      engagedTaskIds: readonly number[]
    }
  | { kind: 'report'; to: AgentName; subject: AgentName; status: 'recovered' }

/** Opaque: the last list, the last questions and the open reports, from the log. */
export type SupervisorState = { readonly __supervisorState: true }

/** `export const supervisor: SupervisorContract` — src/domain/supervisor/
 *  (D9). */
export type SupervisorContract = {
  initial: () => SupervisorState
  /** Takes every event; `task-reminder`, `agent-probe`, `worker-status` and
   *  `register` change something. */
  fold: (state: SupervisorState, event: StoredEvent) => SupervisorState

  /** The last daily list. Its event's id says whether it is still unread. */
  lastListOf: (state: SupervisorState) => { eventId: number; atMs: number } | undefined
  /** Epoch ms of the last `agent-probe` to the agent, of either kind. */
  lastAskedOf: (state: SupervisorState, agent: AgentName) => number | undefined
  /** The agent's last `up-but-stuck` or `down`, with no `recovered` and no
   *  `register` of the agent after it. */
  openReportOf: (
    state: SupervisorState,
    agent: AgentName,
  ) => { status: 'up-but-stuck' | 'down'; atMs: number } | undefined

  /** Pure; the tick. All clocks read from the view's `now` and the injected
   *  config — never ambient time. */
  decide: (view: SupervisorView, config: SupervisorConfig) => readonly SupervisorEffect[]
}
