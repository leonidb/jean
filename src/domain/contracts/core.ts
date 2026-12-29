/**
 * The core contract: the domain's modules as one piece, for the server and for the
 * scenarios alike.
 *
 * IT PUTS TOGETHER AND DECIDES NOTHING. Every answer, event and announcement is
 * what the module says that owns it. What is here is which one is asked, in which
 * order, and with which facts of another one. It is here once, since two that put
 * the modules together would do it in two ways.
 *
 * ── WHAT THE SHELL DOES ──
 *
 * It has the log, the clock, the sessions and the files, and calls this:
 *
 *   at the start          `fold` for every event of the log
 *   a session opens       `connect`, once `agents.decideRegistration` lets it in
 *   a session closes      `disconnect`
 *   an agent calls        `called` first, whatever the call. A tool's call then goes
 *                         to `run`. Every call of an agent ends with `answered`,
 *                         also a refused one and one that isn't a tool's
 *   someone else writes   `send`: the human's chat, Jean itself. What comes over HTTP
 *                         goes to `run`, with whoever wrote it as the caller
 *   on every tick         `supervise`, and `announce`
 *
 * EVENTS that it gets back it appends in their order, and folds each as soon as it is
 * in the log. After the last one comes `answered`, if it was a call, and then
 * `announce`: what the answer tells the caller need not interrupt it as well.
 *
 * WHAT DOESN'T RUN AT ONCE: two calls that change a task, from `run` to the fold of
 * the last event, since each decides by the state as it is, and two tasks would get
 * the same number. And `supervise` waits until the events of the last time are
 * folded, or it would say the same twice.
 *
 * ── THE ORDER IN A FOLD ──
 *
 * Agents, then tasks, then the mailbox, then the rest. Whom an event reaches is
 * decided with the event itself folded: an agent that is subscribed by it hears of
 * it. Folding decides nothing new and appends nothing, so the same log gives the
 * same state.
 *
 * ── WHAT ISN'T IN THE LOG ──
 *
 * The state also has who is connected, when each agent last called, what it was
 * told, and how each message first reached it. After a restart all of it is unknown,
 * never guessed: who hasn't connected yet counts as quiet since the start. A new
 * session starts with no last call, and with nothing told (`notifier.ts`).
 *
 * What the types cannot enforce, and what does: that a call, its events and what
 * others hear of it belong together is held by the scenarios, `src/domain/scenarios`.
 */

import type { AgentsState, RegistrationVerdict } from './agents.ts'
import type { AckAnswer, InboxAnswer, TaskAnswer, TaskInList, ToolName } from './commands.ts'
import type { SearchDoc, SearchResult } from './knowledge.ts'
import type { MailboxState } from './mailbox.ts'
import type { NotifierConfig } from './notifier.ts'
import type { PlaybooksState } from './playbooks.ts'
import type { SendCommand } from './routing.ts'
import type { SupervisorConfig } from './supervisor.ts'
import type { TasksState } from './tasks.ts'
import type { TriggersState } from './triggers.ts'
import type { AgentName, AgentRole, KindDataMap, KnownKind, StoredEvent } from './vocabulary.ts'

/** Opaque: every module's state, and what isn't in the log. */
export type CoreState = { readonly __coreState: true }

export type CoreConfig = { notifier: NotifierConfig; supervisor: SupervisorConfig }

/** An event to append. The log gives it its id and its time. */
export type NewEvent = { [K in KnownKind]: { type: K; stream: string; data: KindDataMap[K] } }[KnownKind]

/** One call of a tool. `infra` is the HTTP API itself and not run here. */
export type Call = {
  tool: Exclude<ToolName, 'infra'>
  /** As it came, unchecked. */
  given: unknown
  /** The name that the call carries. Undefined: the human's own tooling. */
  caller: AgentName | undefined
  /** From an address, where every value is text. */
  asText?: true
}

/** What a call needs that only the shell knows. */
export type Outside = {
  now: number
  isFile: (path: string) => boolean
  /** Whether the chat or the other dojo takes files. */
  takesFiles: (name: AgentName) => boolean
  /** Read before the call, only for the two that need it: for `get_task` the task's
   *  stream, for `search` the whole log. Events that aren't folded yet are left out. */
  log?: readonly StoredEvent[]
  /** Only for `search`: the wiki's pages. Absent if they can't be read. */
  wiki?: readonly SearchDoc[]
  /** Only for `search`: the last event whose memory is in the wiki by now. */
  consolidatedThrough?: number
  /** Only for a `send` from another dojo: what this dojo has on record about it. */
  peerDescription?: string
}

export type Answer =
  | {
      ok: true
      /** What was done, or the lines of `list_tasks`. */
      text?: string
      /** What was read. Of `list_tasks` the same tasks as data. */
      data?: TaskAnswer | SearchResult | InboxAnswer | AckAnswer | { tasks: readonly TaskInList[]; more?: number }
    }
  | {
      ok: false
      text: string
      /** The `kind` of the refusal. Absent if the call itself was wrong. */
      refusal?: string
    }

export type Done = {
  events: readonly NewEvent[]
  answer: Answer
  /** The messages whose text is in the answer, for `answered`. */
  ids?: readonly number[]
  /** Those among them that couldn't be told in full, and why (`messages.ts`). */
  untold?: readonly { id: number; why: string }[]
}

/** A message for a chat or another dojo: the shell hands it over, and goes on with
 *  whether it was taken. It is recorded either way. */
export type HandOver<Then> = { handOver: SendCommand; tried: (delivered: boolean) => Then }

/** An announcement to make, with its words. */
export type Announcement = { to: AgentName; ids: readonly number[]; text: string }

/** The states of the modules, only to read from, with the module's own functions. */
export type Parts = {
  agents: AgentsState
  tasks: TasksState
  mailbox: MailboxState
  triggers: TriggersState
  playbooks: PlaybooksState
}

/** `export const core: CoreContract`, src/domain/core/. */
export type CoreContract = {
  /** Throws if the config is invalid (`notifier.validateConfig`). `now`: when the
   *  server starts. */
  initial: (config: CoreConfig, now: number) => CoreState
  fold: (state: CoreState, event: StoredEvent) => CoreState
  partsOf: (state: CoreState) => Parts
  /** The id of the last event folded, 0 if there was none: `after` in
   *  `activity.ts`. */
  after: (state: CoreState) => number

  /** Its `register`, and a `greet` if one is due. */
  connect: (
    state: CoreState,
    session: { name: AgentName; role: AgentRole; sessionId?: string },
    verdict: Extract<RegistrationVerdict['kind'], 'admit' | 'replace'>,
    now: number,
  ) => { next: CoreState; events: readonly NewEvent[] }
  /** Its `disconnect`. No event for one that isn't connected. */
  disconnect: (state: CoreState, name: AgentName) => { next: CoreState; events: readonly NewEvent[] }

  /** The agent made a call. */
  called: (state: CoreState, agent: AgentName, now: number) => CoreState
  /** Checks the call, does it, and says what was done or why not. */
  run: (state: CoreState, call: Call, outside: Outside) => Done | HandOver<Done>
  /** `ids` came with the answer. The inbox line is absent if nothing is pending, and
   *  what it counts is told by it. */
  answered: (state: CoreState, agent: AgentName, ids?: readonly number[]) => { next: CoreState; inboxLine?: string }

  /** A message that no tool sends. */
  send: (
    state: CoreState,
    cmd: SendCommand,
  ) => { events: readonly NewEvent[] } | HandOver<{ events: readonly NewEvent[] }>

  /** Who is told now that mail is waiting. Only agents that are connected. */
  announce: (state: CoreState, now: number) => { next: CoreState; announcements: readonly Announcement[] }
  /** Whether its session took it. Reported before anything else is asked. */
  announced: (state: CoreState, announcement: Announcement, accepted: boolean) => CoreState

  /** The daily list, the times that came, the questions and the reports. */
  supervise: (state: CoreState, now: number) => readonly NewEvent[]
}
