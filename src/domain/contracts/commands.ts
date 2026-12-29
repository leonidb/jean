/**
 * The commands contract: everything that can be asked of the dojo's tasks,
 * messages and knowledge, once, for every door (ruled 2026-12-27).
 *
 * ── ONE LIST ──
 *
 * A command has a name, fields, who may give it, and an answer. The tool, the
 * HTTP route and the command line are three doors to the same command, and none
 * of them has a field, a check or a text of its own. The tool's description is
 * taken from here too, so it can't drift from what the command does.
 *
 *   the tool       the command's name and fields
 *   over HTTP      `POST /commands/<name>`, the fields as the body. The three that
 *                  only read are `GET /tasks/<id>`, `GET /tasks` and
 *                  `GET /context/search`, the fields as the query. An address has
 *                  only text, so a number in it is read as one: `/tasks/012` and
 *                  `/tasks/12` are the same task. A list has commas: `ids=412,415`
 *   the terminal   `jean send`, `jean board`, `jean task log`, `jean task set`.
 *                  `jean board` reads `GET /board`, which is for programs: every
 *                  task as data, without a limit
 *
 * EVERY TOOL GOES OVER HTTP AND WAITS FOR ITS ANSWER, whoever calls. The
 * WebSocket is for two things: that an agent is there, and the announcement that
 * mail is waiting. So a comment on a task that doesn't exist is refused, not
 * lost.
 *
 * ── THE ANSWER ──
 *
 * `text` says what was done, or why not and what to do instead. It is the answer
 * to a caller at this moment, so unlike a message it may say how a task stands.
 * An answer is never an event and never stored. The caller is "you" in it, "Task 12
 * went from builder to you: T.", "You own it.", and the orchestrator "the sensei",
 * as in a message.
 *
 *   create_task       "Created task 12: T. It is in todo and has no owner."
 *   assign_task       "Task 12 went from builder to architect: T. It is in
 *                     progress." The first time: "Task 12 is with builder: T. It
 *                     is in todo." A task that waits: "It is waiting for the human."
 *                     To nobody: "Task 12 is with nobody: T. It is in todo."
 *   hand_back         "Task 12 is with the sensei: T."
 *   set_task_status   "Task 12 went from todo to in progress: T. builder owns it."
 *                     To waiting: "Task 12 went from in progress to waiting for the
 *                     human: T. …" Without an owner: "… Nobody owns it."
 *                     From waiting to waiting: "Changed what task 12 waits for, to
 *                     the human: T. builder owns it." With a time: "… to something
 *                     outside, until 2026-12-28 09:00 UTC: T. builder owns it."
 *   update_task       "Changed the title and the playbook of task 12."
 *   comment           "Recorded on task 12. It goes to the sensei, builder and
 *                     architect."
 *   subscribe_agent   "architect is subscribed to task 12."
 *   unsubscribe_agent "architect isn't subscribed to task 12 any more."
 *   send              "Sent to builder." To a worker about a task, it also says
 *                     who has it: "builder owns task 12.", "architect owns
 *                     task 12, not builder." or "Nobody owns task 12." To the human
 *                     only "Sent to chat."
 *
 * WHAT CHANGED NOTHING isn't an error, but is said. Assigning a task to its owner:
 * "Task 12 is with builder already: T. Nothing was changed.", or to nobody if it has
 * none: "Task 12 already had no owner: T. Nothing was changed." An update to what it
 * says anyway: "The title of task 12 was the same already: T. Nothing was changed.",
 * or "The title and the playbook of task 12 were the same already: …" And a comment
 * that reaches nobody: "Recorded on task 12. Nobody else is subscribed to it."
 *
 * THE THREE THAT READ answer with what they read. `get_task` returns the task as
 * JSON, `TaskAnswer`, and `search` a `SearchResult`, both the same over HTTP.
 * `list_tasks` returns one line for each task, and over HTTP the same tasks also as
 * data, `TaskInList`. The task where something happened last comes first, by
 * `lastEventAt`, and of two at the same moment the one with the higher number:
 *
 *   12 "Faster login page": in-progress since 3 March, owner builder, last event 4 March
 *   15 "Dark mode": todo since 2 March, no owner, last event 2 March
 *   18 "New logo": waiting since 1 March, owner architect, waits for human until 2026-03-09 08:00 UTC, last event 1 March
 *   3 closed left out.
 *
 * The status stands as the tools take it, so it can be copied into `from`. A day
 * has its year if that isn't this year, "3 March 2025", and days are UTC like times.
 * The last line comes only without `status`, and if there are closed ones. If there
 * is nothing to list, the first line is "No tasks." What doesn't
 * fit is left out from the end, in whole lines, and a line after the tasks says how
 * many: "437 more didn't fit." Over HTTP that number is `more`.
 *
 * HOW MUCH FITS INTO AN ANSWER, for every tool: 48,000 characters, and the inbox
 * line comes beside it. `inbox`, `get_task`, `list_tasks` and `search` leave out what
 * is over, always whole messages, comments, tasks or results. The first one comes
 * however long it is, since it could never be read otherwise. In `get_task` that is
 * the newest of the comments and messages together. JSON is counted as it is sent,
 * without spaces. Only `infra` cuts in the middle, and says so.
 *
 * WHAT IS WRONG IS SAID (ruled 2026-12-28). A wrong call is refused with the
 * reason, and never gets an answer that looks right. So an empty list always means
 * that there is nothing. This holds for every tool, also for the four that aren't
 * commands: `inbox`, `ack`, `memorize` and the sensei's `infra`.
 *
 * The refusals. One that says what to do names the task by its number, as a message
 * does (`messages.ts`):
 *
 *   an unknown field  "search has no field `q`. Its fields: query, limit."
 *   a missing one     "search needs `query`." Or all of them: "set_task_status needs
 *                     `taskId`, `from` and `to`." A text that is empty or has only
 *                     spaces is missing too, and so is an empty `messages`. With
 *                     nothing to change: "update_task needs `title`, `description`
 *                     or `playbook`."
 *   no id or code     "Every message needs its `id` and its `code`. Nothing was
 *                     cleared."
 *   a wrong value     "`status` is todo, in-progress, waiting, done or cancelled."
 *                     "`limit` is a whole number from 1 to 50." "`view` is
 *                     summary or full." "`taskId` is a whole number." "`ids` is
 *                     a list of ids, such as [412, 415]." An empty one is wrong too.
 *                     "`title` is text." "`messages` is true or false." "`files` is
 *                     a list of full paths, such as ["/tmp/login.png"]." "`body` is
 *                     a JSON object." "`path` starts with "/", such as "/agents"."
 *                     Without the "/" it could name another server
 *   a wrong time      "`waitingUntil` needs a time with its offset, such as
 *                     2027-01-15T09:00:00+01:00." Without the offset the server
 *                     would have to guess the time zone. The same for a day that
 *                     doesn't exist
 *   not for waiting   "`waitingUntil` goes only with `waiting`." The same for
 *                     `waitingFor` and `waitingNote`
 *   not in a summary  "`ids` goes only with `full`."
 *   an unknown task   "There is no task 12." Also where naming one is optional, in
 *                     `send` and `memorize`
 *   not the sensei    "Only the sensei can use `assign_task`. Ask the sensei with
 *                     `send`." `hand_back` is for the worker that owns the task, and
 *                     every agent can `comment`
 *   a wrong `from`    "Task 12 isn't in todo. It is done since 3 November, and
 *                     builder owns it. Nothing was changed." The states in a
 *                     sentence: in todo, in progress, waiting, done, cancelled
 *   a closed task     "Task 12 is done. A closed task can only be opened again, to
 *                     todo or in progress."
 *   the same status   "Task 12 is done already."
 *   no owner          "Task 12 has no owner, so nobody can start. Assign task 12 to
 *                     an agent or to yourself first."
 *   waits for nobody  "Say whom task 12 waits for, with `waitingFor`: human or
 *                     external."
 *   nobody, not todo  "Task 12 is in progress. Only a task in todo can be assigned
 *                     to nobody. Set task 12 to todo first."
 *   an unknown name   "No agent called bulider has ever connected." Also in
 *                     `list_tasks`
 *   no sensei         "No sensei has ever connected." For `hand_back`, and for a
 *                     worker's `send`
 *   no mailbox        "Only an agent has a mailbox, and this call isn't from one." For
 *                     `inbox` and `ack`
 *   to oneself        "You can't write to yourself."
 *   not connected     "chat isn't connected, so nothing was sent." The same for
 *                     another dojo that can't be reached; if that shows only after
 *                     the answer, a message says it (`messages.ts`). The `send`
 *                     event is written all the same, with `delivered: false`
 *   a missing file    "There is no file /tmp/login.png. Nothing was sent."
 *   no files there    "shop can't take files. Nothing was sent." For another dojo,
 *                     and a chat that has only text
 *   no such playbook  "There is no playbook reviw. There are: release, review." Or:
 *                     "There is no playbook reviw. This dojo has none."
 *   not the owner     "Task 12 isn't yours to hand back. architect owns it. If you
 *                     have something to report on task 12, use `comment`." Or: "…
 *                     Nobody owns it. …" The sensei's own: "… The sensei owns it. …"
 *   the owner         "builder owns task 12, and the owner can't be unsubscribed.
 *                     Assign task 12 to someone else first."
 *   subscribed        "architect is subscribed to task 12 already."
 *   not subscribed    "architect isn't subscribed to task 12."
 *   no search word    "There is nothing to search for in "what is it": it has only
 *                     common words."
 *   an unread source  "The wiki can't be read, so nothing was searched. Try again."
 *                     Never an empty result
 *
 * ── WHAT IS WAITING ──
 *
 * EVERY ANSWER TO AN AGENT also says how much is waiting for it, the inbox line
 * (`messages.ts`): with every command, done or refused, and with every other
 * call, `inbox`, `ack` and `infra` among them. A busy agent hears about its mail
 * with its next call, one that makes none by the announcement (`notifier.ts`).
 *
 * IT IS THE CALLER'S, by the name that the call carries, never that of an agent
 * the request asks about. Otherwise one agent would hear what waits for another,
 * and the other would count as told.
 *
 * It travels as the header `x-jean-inbox`, since a body can have any form. The
 * plugin puts it after the answer.
 *
 * ── OLDER CALLERS ──
 *
 * `POST /send` STAYS beside the command: it is also how dojos write to each other,
 * and the other one can have an older Jean. So a `taskId` in it can be text, which
 * is read as a number, and one that is no task here is left out instead of refused.
 *
 * AN OLD PLUGIN is refused, because it would send comments and messages over the
 * WebSocket. A plugin says its version when it connects and on every call. One
 * that says none is old. On connecting it gets a message of type `error`, the only
 * one after which an old plugin stops trying, and its calls over HTTP are refused
 * too: "This session runs an older Jean than the server. Close this session and
 * start the agent again." Without that the agent would go on working and never hear
 * about its mail. The same `error` goes to every session that is refused, such as a
 * second one with the same name.
 *
 * ── BEFORE THE FIRST CALL ──
 *
 * What an agent reads when it connects. The tools explain themselves, so it says
 * only who the agent is, which skills to load, and how mail comes and goes. The
 * skills come first and not with the first message, since the human can also work
 * with an agent in its own terminal:
 *
 *   a worker     "You are connected to the Jean orchestration system as agent
 *                "builder"."
 *                "Before you do anything else, load the skills jean-worker and
 *                context, and follow them."
 *   the sensei   "You are the sensei (orchestrator) in the Jean system, agent
 *                "sensei"."
 *                "Before you do anything else, load the skills jean-sensei and
 *                context, and follow them."
 *   both         "Messages to you land in YOUR MAILBOX on infra; what reaches your
 *                session is infra's announcement (a push or the inbox line on a
 *                response). When one arrives: read the mailbox with the `inbox`
 *                tool (`view: 'full'` returns full payloads with ack codes), act
 *                on what it says, then `ack({messages: [{id, code}, ...]})` for what
 *                you handled or decided about. Neither reading nor answering is
 *                acking — infra keeps re-announcing while anything sits unacked."
 *   a worker     "The sensei doesn't see your session. What it should know, you
 *                tell it with `send`, `comment` or `hand_back`."
 *
 * ONLY THE SENSEI HAS `infra`, the tool for the HTTP API, for what has no command.
 * An address refuses what a command would: a field it doesn't know, in the query or
 * the body, "/history has no field `taskID`. Its fields: taskId, stream, last, raw,
 * diagnostics.", a wrong value, and a task or an agent that doesn't exist.
 *
 *   the sensei   "Call Jean's HTTP API for what has no tool of its own:
 *                `GET /agents` for who is connected, `GET /playbooks` and
 *                `/playbooks/<id>`, `GET /permissions`, and triggers.
 *                `POST /triggers` creates one that sends `prompt` to `agent`:
 *                regularly with `cron`, such as "0 8 * * 1-5" in this machine's
 *                time zone, or once with `at`, such as 2027-01-15T09:00:00+01:00.
 *                You can name it with `id`. `GET /triggers` lists them,
 *                `POST /triggers/<id>/fire` fires one now, and
 *                `DELETE /triggers/<id>` removes it. Responses above ~48KB are
 *                truncated."
 *     method     "What to do there: `GET` only reads."
 *     path       "API path starting with "/", such as "/agents"."
 *     body       "The fields for a `POST` or `PATCH`, as a JSON object."
 *
 * ── THE MAILBOX AND MEMORIES ──
 *
 * `inbox`, `ack` and `memorize` aren't commands either. Every agent has them, with
 * the same texts. Over HTTP they are `GET /inbox`, `POST /ack` and
 * `POST /context/memorize`, with the same fields (`OtherTools`) and refusals.
 *
 *   inbox        "Read the messages waiting for you. If there are several, the
 *                summary shows which to read first. The human's come first.
 *                Reading clears nothing, only `ack` does."
 *     view       "`summary`, the default: one line per message, with its id,
 *                sender, age and how it starts. `full`: the whole messages,
 *                each with the code that `ack` needs."
 *     ids        "Only these messages, by their ids from the summary. Only with
 *                `full`."
 *   ack          "Clear messages once you have decided what to do about each, even
 *                if that is nothing. Answering a message doesn't clear it, and Jean
 *                announces it again until you do. If one isn't cleared, the answer
 *                says which and why."
 *     messages   "The messages to clear, each with its `id` and its `code`."
 *     id         "The message's id." In each message
 *     code       "The code that came with the message in `full`." In each message
 *   memorize     "Record what will matter beyond the current task, for every agent
 *                in this dojo: a decision, a finding, how your human wants
 *                something done. The search finds it at once, and the librarian
 *                works it into the wiki at night. What concerns only one task goes
 *                in a `comment` on it."
 *     text       "One thing, written so that somebody who wasn't there understands
 *                it. If it corrects a page of the wiki, name the page."
 *     taskId     "The task it came up in."
 *
 * `inbox` answers with the messages (`InboxAnswer`), and `ack` with how many it
 * cleared, how many are left, and the ids that cleared nothing (`AckAnswer`).
 * `memorize` answers "Memorized.", with a task "Memorized, from task 12."
 *
 * What the types cannot enforce, and what does: that the tools have the words that
 * stand here, that a wrong call is refused, the text of every answer and refusal, and
 * what is left out of a long one are held by `commands.conformance.test.ts`; that each
 * door reaches its command, that every command and every other call brings the
 * inbox line, and what an agent reads on connecting, by the shell's own tests.
 */

import type { SearchResult } from './knowledge.ts'
import type { AckDecision, AckPair, SummaryLine } from './mailbox.ts'
import type { Message } from './messages.ts'
import type { PlaybookInclude } from './playbooks.ts'
import type {
  AssignDecision,
  CreateDecision,
  HandBackDecision,
  NotAnAgent,
  StatusDecision,
  SubscribeDecision,
  Task,
  UnsubscribeDecision,
  UpdateDecision,
} from './tasks.ts'
import type { AgentName, AgentRole, TaskStatus, Time, WaitingFor } from './vocabulary.ts'

/** The fields of every command, by its name. `undefined` fields are optional. The
 *  tool's schema has the same types: a `taskId` is an `integer`, and `waitingUntil`
 *  has the `format` `date-time`. */
export type Commands = {
  create_task: { title: string; description?: string; playbook?: string }
  /** `null`: nobody. */
  assign_task: { taskId: number; owner: AgentName | null }
  hand_back: { taskId: number; note: string }
  set_task_status: {
    taskId: number
    from: TaskStatus
    to: TaskStatus
    waitingFor?: WaitingFor
    waitingNote?: string
    waitingUntil?: Time
  }
  update_task: { taskId: number; title?: string; description?: string; playbook?: string | null }
  comment: { taskId: number; text: string }
  subscribe_agent: { taskId: number; agent: AgentName }
  unsubscribe_agent: { taskId: number; agent: AgentName }
  /** A worker's tool has no `to`: its message goes to the sensei, and a `to` is
   *  refused like any unknown field. */
  send: { to?: AgentName; text: string; taskId?: number; files?: readonly string[] }
  get_task: { taskId: number; messages?: boolean; before?: number }
  list_tasks: { status?: TaskStatus; owner?: AgentName }
  search: { query: string; limit?: number }
}

export type CommandName = keyof Commands

/** The fields of the tools that aren't commands: for the mailbox and memories, and
 *  the sensei's `infra`. */
export type OtherTools = {
  inbox: { view?: 'summary' | 'full'; ids?: readonly number[] }
  ack: { messages: readonly AckPair[] }
  memorize: { text: string; taskId?: number }
  infra: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: Readonly<Record<string, unknown>> }
}

export type Tools = Commands & OtherTools
export type ToolName = keyof Tools

/** What `get_task` returns, with the fields in this order. One that the task
 *  doesn't have is left out. */
export type TaskAnswer = Pick<
  Task,
  | 'id'
  | 'title'
  | 'status'
  | 'statusSince'
  | 'owner'
  | 'previousOwners'
  | 'waitingFor'
  | 'waitingNote'
  | 'waitingUntil'
  | 'description'
> & {
  /** Whole, not only its id. `missing`: the task names one whose file is gone. */
  playbook?: PlaybookInclude | { id: string; missing: true }
  subscribers: readonly AgentName[]
  lastEventAt: Time
  /** The oldest first, the notes of hand-backs among them. */
  comments: readonly { id: number; time: Time; agent: AgentName; text: string }[]
  /** How many older ones didn't fit. */
  olderComments?: number
  /** Only if asked for. No `to`: it went to the sensei. */
  messages?: readonly { id: number; time: Time; from: string; to?: AgentName; text: string }[]
  olderMessages?: number
}

/** One task of `list_tasks`, as data. */
export type TaskInList = Pick<
  Task,
  'id' | 'title' | 'status' | 'statusSince' | 'owner' | 'waitingFor' | 'waitingUntil' | 'lastEventAt'
>

export type InboxAnswer =
  | {
      /** `age` as in a message: "5 minutes", "2 hours", "a day". The rest is `SummaryLine`'s. */
      summary: readonly ({ id: number; from?: AgentName; age: string } & Pick<SummaryLine, 'text' | 'quote'>)[]
      more?: number
    }
  | {
      messages: readonly Message[]
      /** Of the `ids` asked for, those that aren't in the mailbox. Always there with
       *  `ids`, also empty. */
      missing?: readonly number[]
      /** How many didn't fit. */
      more?: number
    }

export type AckAnswer = {
  cleared: number
  remaining: number
  /** Left out if there are none. */
  notCleared?: readonly { id: number; why: 'wrong code' | 'not in your mailbox' }[]
}

/** What an agent has, as its client takes it. */
export type Tool = {
  name: ToolName
  description: string
  /** JSON Schema. Each property has its `description`. */
  inputSchema: {
    type: 'object'
    properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    required: readonly string[]
    additionalProperties: false
  }
}

/** The fields as every command gets them: checked, a time in UTC, and `limit` and
 *  `view` there also if the caller left them out. */
export type Checked = Omit<Tools, 'search' | 'inbox'> & {
  search: Required<Tools['search']>
  inbox: Tools['inbox'] & { view: 'summary' | 'full' }
}

type UnknownTask = { ok: false; refusal: { kind: 'unknown-task' } }
type NoMailbox = { ok: false; refusal: { kind: 'no-mailbox' } }

export type SendRefusal =
  | { kind: 'unknown-task' }
  | { kind: 'no-orchestrator' }
  | { kind: 'to-oneself' }
  | NotAnAgent
  | { kind: 'missing-file'; path: string }
  | { kind: 'takes-no-files'; name: AgentName }

export type SendFacts = {
  orchestrator: AgentName | undefined
  taskExists: (id: number) => boolean
  /** An agent, a chat or another dojo that has ever connected. Whether a chat or a
   *  dojo is there now shows when it is tried. */
  isKnown: (name: AgentName) => boolean
  takesFiles: (name: AgentName) => boolean
  isFile: (path: string) => boolean
}

/** What a call led to, for its text. Of the three that read only the refusals. */
export type Results = {
  create_task: { ok: true; taskId: number } | Extract<CreateDecision, { ok: false }>
  assign_task: AssignDecision
  hand_back: HandBackDecision
  set_task_status: StatusDecision
  update_task: UpdateDecision
  /** Who hears of it, without the caller. */
  comment: { ok: true; hearers: readonly AgentName[] } | UnknownTask
  subscribe_agent: SubscribeDecision
  unsubscribe_agent: UnsubscribeDecision
  /** `not-connected` shows only when it is tried. */
  send: { ok: true } | { ok: false; refusal: SendRefusal | { kind: 'not-connected'; name: AgentName } }
  get_task: UnknownTask
  list_tasks: { ok: false; refusal: NotAnAgent }
  search: { ok: false; refusal: { kind: 'only-common-words' } | { kind: 'unread-source'; source: 'wiki' } }
  memorize: { ok: true } | UnknownTask
  inbox: NoMailbox
  ack: NoMailbox
}

/** What a text needs beyond the call and its result. */
export type AnswerFacts = {
  now: number
  caller: AgentName | undefined
  orchestrator: AgentName | undefined
  roleOf: (name: AgentName) => AgentRole | undefined
  /** The task that the call names, as it stood BEFORE the call. */
  task?: Task
  /** The ids of all there are. */
  playbooks: readonly string[]
}

/** The longest answer, in characters. */
export const ANSWER_LIMIT = 48_000

/**
 * The descriptions, word for word:
 *
 *   create_task        "Create a task. It starts in `todo` and has no owner yet.
 *                      `assign_task` gives it one."
 *     title            "What it is about, in a few words."
 *     description      "What should come out of it and why, with everything that
 *                      whoever works on it needs to know."
 *     playbook         "The id of the playbook it follows. With `infra`,
 *                      `GET /playbooks` lists them."
 *   assign_task        "Set who has a task: an agent, or yourself. The status
 *                      stays, so this doesn't start the task. `set_task_status`
 *                      does."
 *     taskId           "The task's number."
 *     owner            "The agent's name, or your own to take it yourself. `null`
 *                      takes the owner away, only in `todo`."
 *   hand_back          "Hand your task back to the sensei when you are finished or
 *                      can't go on. To ask something and keep the task, use
 *                      `send`."
 *     taskId           "The task's number."
 *     note             "Your report: what you did, and what should happen next, for
 *                      example that the task can be closed."
 *   set_task_status    "Change a task's status: start it (`in-progress`), let it
 *                      wait (`waiting`), close it (`done`, `cancelled`), or open it
 *                      again. The owner stays. Starting needs an owner, waiting
 *                      needs `waitingFor`. A closed task can only go to `todo` or
 *                      `in-progress`."
 *     taskId           "The task's number."
 *     from             "The status it is in now. If that's wrong, nothing changes,
 *                      and you learn how it stands."
 *     to               "The status it should be in. From `waiting` to `waiting`
 *                      replaces whom it waits for, the note and the time."
 *     waitingFor       "Whom it waits for: `human`, or `external` for something
 *                      outside. Only with `waiting`, which needs it."
 *     waitingNote      "What it waits for. Only with `waiting`."
 *     waitingUntil     "At this time you get a message. The status stays. Until
 *                      then the task isn't on the daily list. With time and offset,
 *                      such as 2027-01-15T09:00:00+01:00. Only with `waiting`."
 *   update_task        "Correct a task's title, description or playbook. What you
 *                      give replaces the old one. To add something to its record,
 *                      use `comment`."
 *     taskId           "The task's number."
 *     title            "The new title."
 *     description      "The whole new description."
 *     playbook         "The id of the new playbook. `null` takes it away."
 *   comment            "Record something on a task, your own or any other, for
 *                      whoever reads it later: a finding, a decision, a
 *                      recommendation, a finished step. Everyone subscribed to the
 *                      task hears about it."
 *     taskId           "The task's number."
 *     text             "Your note, written so that somebody who wasn't there
 *                      understands it."
 *   subscribe_agent    "Let an agent hear what happens to a task that isn't its
 *                      own. The owner is subscribed by itself, and stays so when
 *                      the task goes to somebody else."
 *     taskId           "The task's number."
 *     agent            "The agent's name."
 *   unsubscribe_agent  "Stop an agent from hearing about a task, if you think it's
 *                      time, for example when it gets a different task. You don't
 *                      have to. The owner can't be unsubscribed."
 *     taskId           "The task's number."
 *     agent            "The agent's name."
 *   send, sensei       "Write to an agent, to the human through a chat, or to
 *                      another dojo. It changes nothing about a task."
 *     to               "The name of an agent, of the human's chat, or of another
 *                      dojo."
 *   send, worker       "Write to the sensei: a question, an interim result, an
 *                      answer. You keep your task."
 *     text             "The message."
 *     taskId           "The task it is about, so that it can be found there."
 *     files            "Files to send along, by their full path on this machine."
 *   get_task           "Read a task: its description, status, owner, everyone who
 *                      owned it before, playbook, subscribers and comments. If not
 *                      all comments fit, you get the newest and the number of
 *                      older ones."
 *     taskId           "The task's number."
 *     messages         "Also the messages that name the task."
 *     before           "Comments, and messages if you ask for them, older than
 *                      this id."
 *   list_tasks         "List tasks, one line each: title, status and since when,
 *                      owner, whom it waits for and until when, and when something
 *                      last happened to it. Without `status` you get the open
 *                      ones. Old, closed tasks are easier to find with `search`.
 *                      If not all fit, you get those where something happened
 *                      last, and how many are left out."
 *     status           "Only tasks in this status."
 *     owner            "Only tasks of this agent."
 *   search             "Search everything the dojo knows: the wiki, what was
 *                      memorized since, all tasks with their comments, also closed
 *                      ones, and the conversation with the human through a chat. It
 *                      looks for whole words. If it finds nothing, nothing there
 *                      contains any of them. A result shows where to read; read it
 *                      before you rely on it."
 *     query            "The words to look for."
 *     limit            "How many results at most. 8 without it."
 *
 * `export const commands: CommandsContract`, src/domain/commands/.
 */
export type CommandsContract = {
  /** The tools of an agent, with the descriptions that stand here. */
  toolsFor: (role: 'sensei' | 'worker') => readonly Tool[]

  /** The call's fields, or why it is refused. Whoever isn't a `worker` can use every
   *  tool: the human's own tooling has no role. `asText` for an address, where every
   *  value is text. */
  check: <N extends ToolName>(
    name: N,
    given: unknown,
    caller: { role: AgentRole | undefined; asText?: true },
  ) => { ok: true; fields: Checked[N] } | { ok: false; text: string }

  /** Why a message can't be sent, before it is tried. `to` is left out by a worker. */
  refuseSend: (
    cmd: { from: AgentName; to?: AgentName; taskId?: number; files?: readonly string[] },
    facts: SendFacts,
  ) => SendRefusal | undefined

  /** What was done, or why not and what to do instead. */
  textFor: <N extends keyof Results>(name: N, fields: Checked[N], result: Results[N], facts: AnswerFacts) => string

  listTasks: (
    tasks: readonly Task[],
    fields: Checked['list_tasks'],
    now: number,
  ) => { text: string; tasks: readonly TaskInList[]; more?: number }

  /** `comments` and `messages` are all there are, the oldest first, and `messages` is
   *  there only if asked for. */
  getTask: (
    task: Task,
    about: Pick<TaskAnswer, 'playbook' | 'subscribers' | 'comments' | 'messages'>,
    before?: number,
  ) => TaskAnswer

  /** The result as it fits into the answer. */
  fitSearch: (result: SearchResult) => SearchResult
  inbox: (
    mail: { summary: readonly SummaryLine[] } | { messages: readonly Message[]; missing?: readonly number[] },
  ) => InboxAnswer
  ack: (decision: Pick<AckDecision, 'cleared' | 'notCleared'>, remaining: number) => AckAnswer
}
