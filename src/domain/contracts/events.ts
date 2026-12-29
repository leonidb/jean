/**
 * The events contract: the format of the log's events, and how older ones
 * are read (ruled 2026-12-27).
 *
 * ── ONE NUMBER ──
 *
 * `FORMAT` is one number for the format of ALL events, not one per kind. Every
 * event is written with it as `format`; an event without one is format 1. It
 * goes up only when older events need translating, or when an older Jean would
 * misread the new ones. A new optional field, or a new kind that an older Jean
 * can ignore without showing or deciding anything wrong, leaves it as it is.
 *
 * On each event and not once per log, because a log can hold the formats in
 * any order: an older Jean may have written to it after a newer one.
 *
 * `id` gives the order. Several events can share one `ts`.
 *
 * ── TRANSLATED ON READ ──
 *
 * The log is never rewritten. `upToDate` answers an event in the current
 * format, and EVERY reader of the log gets that answer: the replay at start,
 * `/history` (raw as well), a task's messages, the commands that open the file
 * themselves. So nothing behind it knows an older form. A read by kind or by
 * stream filters AFTER it, by the current names.
 *
 * ONE EVENT IN, ONE OUT, with its `id` and `ts`, and its `stream` but for the
 * zeros in a task's number. Acks name ids, and of two events with one id a mailbox
 * keeps only the second.
 *
 * FROM THE EVENT ALONE. What it doesn't say stays absent: a translated
 * `task-handed` has no `previousAgent`.
 *
 * BY THE NUMBER, never by what an event looks like. A translated event keeps
 * the number it was written with, and translating it twice changes nothing. An
 * event with a higher number is left as it is.
 *
 * NOBODY'S MAIL CHANGES. A translated log gives the same recipients and pending
 * mail as before, and the same board, where an agent that a task was only
 * queued for now is its owner and `assigned` is `todo`. Ack codes are computed from the event as it is read:
 * one fetched before the update for a translated event clears nothing
 * afterwards, and fetching again gives the new one, as with any stale code.
 * One kind of mail is added: a comment that named task 012 as "12" got a stream
 * that was no task's, and reached nobody. Now it is on the task, and unread.
 *
 * ── FORMAT 2 ──
 *
 *   task-status             → the same, with `blockedOn`, `blockedNote` and
 *                             `resumeAt` as `waitingFor`, `waitingNote` and
 *                             `waitingUntil`
 *   task-blocked            → such a `task-status` from `waiting` to `waiting`, its
 *                             `note` as `waitingNote`
 *   task-updated that       → `task-handed`, also when the task was with that
 *     names an agent          agent already: the event still sets `agent` on
 *                             one that had none. A `description` beside it
 *                             stays on it
 *   task-reverted           → `task-status` with the same `from` and `to`
 *   reply                   → `send`, `from` the one who wrote it, `queued`. It
 *                             has no `agent`, and that means the orchestrator
 *   agent-down              → `worker-status` with the status `down`, about its
 *                             `subject`
 *   anything else           → as it is, a `task-updated` with neither too
 *
 * And in every kind, a task's number, which was text such as "012", is a number:
 * `taskId`, `taskIds`, and the stream, `task-012` → `task-12`. Nothing checked it
 * then, so it can be other text. That is left out of the field, and such a stream
 * stays as it is (`taskIdFromStream`).
 *
 * And a time has the form of `Time`: `sentAt`, which was a number of milliseconds,
 * and `waitingUntil` and the `at` of a trigger, which stood as somebody had given
 * them.
 * One without an offset is in this machine's time zone, as it was read then. Text
 * that is no time is left out.
 *
 * A reminder, a probe and a report no longer hold a `text`, and nothing reads the
 * one in an older event. An old `task-reminder` is about one task, a new one about
 * all of them.
 *
 * The older forms the modules read themselves, such as acks without a caller and
 * the status `assigned`, stay where they are. So a task's history shows that
 * status as it was written.
 *
 * ONE MODULE BEHIND THE TRANSLATION READS THE NUMBER: the tasks fold. Whether a
 * `queue` names an agent is more than the event says, and a translation can't
 * add the subscriptions that weren't written then. So `tasks.ts` keeps format
 * 1's rules for both, by the event's own number, never by the log's or a
 * neighbour's.
 *
 * ── A LINE CUT SHORT ──
 *
 * One event is one line, and a decision's events are written one after the other
 * (`tasks.ts` has their order). A crash can cut the last line short: a last line
 * that is no event. Every reader leaves it out. The server removes it once, at
 * start, when it has seen that the log isn't from a newer Jean, and before it writes
 * anything else. Nobody was told of it. One that is complete and only lacks its line
 * end stays. No other reader removes anything: in the log of a running dojo, an
 * unfinished line is one being written.
 *
 * ── A LOG FROM A NEWER JEAN ──
 *
 * The server refuses to start on it, before it writes or sends anything. It
 * would misread the board and go on writing by it: reminders, reports and
 * moves for the wrong agents. A command that only reads shows what it can, and
 * says that the log is newer.
 *
 * What the types cannot enforce, and what does: the translation and the newer log
 * are held by `events.conformance.test.ts`; that every event gets the number, that
 * reading filters after the translation, and the line cut short by
 * `src/es/store.test.ts`.
 */

import type { AgentName, StoredEvent, WaitingFor } from './vocabulary.ts'

export const FORMAT = 2

/** `task-blocked` in format 1: a change of the park alone. */
export type TaskBlockedV1 = {
  blockedOn: WaitingFor
  note?: string
  actor?: string
  /** As it was given. */
  resumeAt?: string
}

/** `task-updated` in format 1: a new agent, a new description, both, or in a
 *  few old events neither. */
export type TaskUpdatedV1 = {
  agent?: AgentName
  description?: string
  actor?: string
}

/** `export const events: EventsContract`, src/domain/events/. */
export type EventsContract = {
  /** One stored event in the current format. */
  upToDate: (event: StoredEvent) => StoredEvent
  /** The highest format in the log, when it is above `FORMAT`. */
  newerFormat: (log: readonly StoredEvent[]) => number | undefined
}
