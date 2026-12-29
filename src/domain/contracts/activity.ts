/**
 * The activity contract: what each agent received, in `.jean/activity.jsonl`
 * (ruled 2026-12-28).
 *
 * THE PRINCIPLE: from the event log and this file together, the exact sequence of
 * what happened and what each agent received can be reproduced. What it reacted to
 * can't. So a line never holds the text of an answer or a message: that follows
 * from the call and the events up to `after`. The one exception is the reason for
 * an error, since that can lie outside the two files: a file that doesn't exist, a
 * wiki that can't be read, a full disk.
 *
 * `after` IS THE LAST EVENT IN THE STATE THAT THIS WAS MADE FROM: every event up to
 * it was in, none after it. An event is in the state only once it is written to the
 * log. An answer, its inbox line and `after` are made in one step, with nothing
 * awaited in between, and an answer that reads the log's file leaves out what comes
 * after. So a call's own events are always in, and one that comes in while the
 * answer is on its way comes later in the sequence.
 *
 * THE ORDER OF THE LINES is the order in which they were made, also for two calls
 * at once or an announcement beside an answer. `after` never goes down.
 *
 * JEAN ONLY WRITES IT. Nothing is computed from it, and nothing waits for a line.
 * One that can't be written is kept and written before the next one, and the
 * server's own log says so once. A regular stop writes what is left.
 *
 * What the types cannot enforce, and what does: the shell's own tests play a
 * made-up day, with several calls at once and a restart, and keep what every agent
 * was handed. They make the same again from the two files alone, with the domain's
 * own functions, and compare.
 */

import type { AgentName, Time } from './vocabulary.ts'

type Line = {
  time: Time
  /** An event's id. */
  after: number
}

/** The server started: nobody is connected yet. */
export type StartedLine = Line & { kind: 'started'; version: string }

/** An announcement that the agent's session took. */
export type AnnouncedLine = Line & {
  kind: 'announced'
  agent: AgentName
  /** The messages it told the agent about. */
  ids: readonly number[]
}

/** An answer to a call that names an agent of this dojo, a refusal and a 404 too. */
export type AnsweredLine = Line & {
  kind: 'answered'
  agent: AgentName
  /** Method and path with its query: "GET /tasks/12", "POST /commands/comment". */
  call: string
  /** The HTTP status. */
  result: number
  /** The events that the call wrote. */
  wrote?: readonly number[]
  /** Only for a command that wrote none: its fields, without what somebody wrote
   *  (`title`, `description`, `text`, `note`, `waitingNote`, `files`). */
  fields?: Readonly<Record<string, unknown>>
  /** For every error, 4xx and 5xx, whatever the call: the reason, in the words the
   *  agent got. It can name the path of a missing file, but never holds anything
   *  else that `fields` leaves out. */
  error?: string
  /** The messages whose text came with it, by a fetch or a summary. */
  ids?: readonly number[]
  /** Those among them that couldn't be told in full, and why (`messages.ts`). */
  untold?: readonly { id: number; why: string }[]
}

export type ActivityLine = StartedLine | AnnouncedLine | AnsweredLine
