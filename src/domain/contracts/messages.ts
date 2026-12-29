/**
 * The messages contract: what an agent reads in its mailbox (ruled 2026-12-27).
 *
 * ── TWO LAYERS ──
 *
 * The log holds EVENTS: what happened, the same for everybody. On top of them an
 * agent acts with a TOOL, and is told something with a MESSAGE, so it never has
 * to know which kinds of events there are. Neither a tool call nor a message is
 * an event, and neither is stored.
 *
 * ONE EVENT, ONE MESSAGE for each of its recipients, with the event's id and
 * code. Recipients, pending pairs, codes and announcements go by the event and
 * know nothing of messages.
 *
 * ── IT SAYS WHAT HAPPENED ──
 *
 * The text is made FROM THE LOG UP TO AND INCLUDING THE EVENT: what happened, and
 * by whom, in the past tense. When a task was assigned or its time came, it also
 * names the status, and when its status changed the owner, as they were right after
 * the event (`tasks.momentOf`). It never says how things stand now (ruled
 * 2026-12-27): that is the answer of `get_task` and `list_tasks`. So the board
 * isn't among the facts, and reading an event twice gives the same text. The
 * events the clock writes say how it was when they were written, and hold what
 * that takes.
 *
 * IT NEVER GUESSES. Jean knows what is in the log, who was connected and which
 * calls were made. It doesn't know whether an agent is working, has understood
 * something or will read it. What a text may add is WHAT TO DO, such as "Load
 * task 12 and start."
 *
 * A SENTENCE THAT ASKS THE READER SOMETHING, OR TELLS IT WHAT TO DO, names the
 * task by its number, never only "it", and says what to do in each case.
 *
 * NAMES ARE LOOKED UP, since they are how the reader finds the thing: a task's
 * title, as it is when the message is read, and which name is the sensei or a
 * human.
 *
 * EVERY KIND THAT CAN HAVE A RECIPIENT HAS A TEXT HERE, as it has a row in
 * `resolution.ts`. A new kind declares both before it is written. If an event
 * lacks something that its text takes, the text is "This can't be told in full:
 * task-reminder.", with its kind, and a `quote` it has comes all the same. So every
 * message can be read and cleared. Why it can't is in `untold`, for the shell to
 * write down (`activity.ts`).
 *
 * ── WHOSE WORDS ──
 *
 * `text` is Jean's. What an agent or a human wrote is in `quote`, unchanged,
 * and never inside the text: a line in it that reads like one of Jean's is
 * still theirs. The one exception is a task's title, in quotation marks.
 *
 * NAMES ARE EXACT and stand without an article, since the name is also the
 * address to answer to. The orchestrator is "the sensei", an agent of role
 * `user` "the human".
 *
 * A CALLER WITHOUT A NAME IS "SOMEONE". The actor `cli` is "someone on the command
 * line" and `api` "someone using the HTTP API", in every text. The human, a script
 * and an agent can all call both, and Jean can't tell which it was.
 *
 * ── THE TEXTS ──
 *
 * "T" stands for the title: `"Faster login page"`.
 *
 *   task-handed, to the        "The sensei assigned task 12 to you: T. Status: in
 *   new owner                  progress. Load task 12 and start." In any other
 *                              status: "… Status: todo. Don't start until task 12 is
 *                              in progress." While it waits, it says for whom, here
 *                              and below: "Status: waiting for the human." For
 *                              `external` that is "something outside", for any other
 *                              "the" and the word itself
 *     handed back              "builder handed task 12 back to you: T. Status: in
 *                              progress." The note is the `quote`
 *     to anybody else          "The sensei assigned task 12 to architect: T. Status:
 *                              todo." / "The sensei assigned task 12 to nobody: T.
 *                              Status: todo." / "builder handed task 12 back to the
 *                              sensei: T. Status: in progress."
 *   task-status, to the        "The sensei set task 12 from todo to in progress: T.
 *   owner                      Owner: you. Load task 12 and start." To any other
 *                              status: "The sensei set task 12 from in progress to
 *                              done: T. Owner: you."
 *     to anybody else          "The sensei set task 12 from todo to in progress: T.
 *                              Owner: builder." Without one: "Owner: nobody." From
 *                              `jean task set`: "Someone on the command line set
 *                              task 12 from in progress to done: T. Owner: builder."
 *     to waiting               "The sensei set task 12 from in progress to waiting
 *                              for the human: T. Owner: builder." With a time: "… to
 *                              waiting for something outside, until 2026-12-28 09:00
 *                              UTC: T. Owner: builder." The park's note is the
 *                              `quote`
 *     waiting to waiting       "The sensei changed what task 12 waits for, to the
 *                              human: T. Owner: builder." The time and the note as
 *                              above
 *   task-due                   "The time set for task 12 has come: T. Status: waiting
 *                              for something outside."
 *   task-created               "Someone using the HTTP API created task 12: T."
 *   task-updated               "The sensei changed the description of task 12: T."
 *                              The same for the title and the playbook, or several
 *                              of them. "If you are working on task 12, load it
 *                              again."
 *   task-comment               "builder commented on task 12: T." The comment is the
 *                              `quote`
 *   task-subscribed            "The sensei subscribed you to task 12: T. You'll get a
 *                              message when something happens to task 12. This didn't
 *                              change its owner."
 *   send                       "builder wrote, about task 12: T." or "The sensei
 *                              wrote." From another dojo "The dojo shop wrote." (a
 *                              task it names is its own, so it isn't shown), from
 *                              `jean send` "Someone on the command line wrote." From
 *                              the human, with the name of the chat, "The human
 *                              wrote, through chat. Answer there, with `send`.", and
 *                              "It is about task 12: T." after that. Only the sensei
 *                              is told to answer there, since a worker's `send` goes
 *                              to the sensei. For a worker it is "The human wrote,
 *                              through chat." and "…, through chat, about task 12: T."
 *                              What comes from `infra` is Jean's own sentence, that
 *                              another dojo didn't get a message, so it is the text
 *                              as it stands
 *   task-reminder              "3 open tasks had no change and no comment for a day:
 *                              12 T, 15 T, 18 T. `list_tasks` shows how they stand."
 *   agent-probe, stuck         "Are you still working on task 12, T? It was in
 *                              progress with you, and you made no call to Jean for 30
 *                              minutes. If you are still working, acknowledge this
 *                              message and go on. If you are waiting for an answer,
 *                              send your question again. If the task is finished or
 *                              you can't go on with it, hand task 12 back to the
 *                              sensei with `hand_back`."
 *     several tasks            "Are you still working on tasks 12 T and 15 T? They
 *                              were in progress with you, …" At the end: "If task 12
 *                              or 15 is finished or you can't go on with it, hand
 *                              that task back to the sensei with `hand_back`."
 *     to the sensei            "Task 12, T, was in progress with you, and you made no
 *                              call to Jean for 10 minutes. Go on with the task,
 *                              close it, or assign it to an agent. If nobody in the
 *                              dojo can go on with it, set it to waiting."
 *     several tasks            "Tasks 12 T and 15 T were in progress with you, and
 *                              you made no call to Jean for 10 minutes. Go on with
 *                              each task, close it, or assign it to an agent. If
 *                              nobody in the dojo can go on with one, set that task
 *                              to waiting."
 *   agent-probe, idle          "You made no call to Jean for a day, and had no task
 *                              in progress or waiting. Are you still there? If you
 *                              are, acknowledge this message, that's enough."
 *   worker-status              "builder made no call to Jean for 35 minutes. Task 12,
 *                              T, was in progress with builder. Its session was
 *                              connected." / "… Its session wasn't connected." /
 *                              "builder made a call to Jean again."
 *     several tasks            "… Tasks 12 T and 15 T were in progress with builder.
 *                              …"
 *   register, disconnect       "builder connected." / "builder disconnected." A chat is
 *                              only the bridge: "The human's chat dashboard connected."
 *                              And "The dojo shop connected."
 *   trigger-fired              "The trigger morning-brief fired." The prompt is the
 *                              `quote`
 *   wiki-consolidated          "The librarian updated the wiki: 3 pages changed, 1
 *                              new." If it left something open, also: "It couldn't
 *                              settle 2 things. Settle them or ask the human, and
 *                              memorize the answers." The `quote` has them, each on
 *                              a line of its own. A number the event lacks is 0
 *   greet                      "You connected. If you need to get up to speed,
 *                              `list_tasks` shows the open tasks, and
 *                              `GET /history?last=20` with the tool `infra` shows
 *                              what happened last."
 *
 * Three tasks or more in one text: "tasks 12 T, 15 T and 18 T", and without the
 * titles "task 12, 15 or 18". One of a thing is told as one: "1 open task had …
 * shows how it stands.", "1 page changed", "It couldn't settle 1 thing. Settle it
 * or ask the human, and memorize the answer." How long something took is told in
 * minutes up to 119, then in whole hours from "2 hours" on, and from a day on in
 * whole days: "a day", "2 days".
 *
 * ── THE INBOX LINE ──
 *
 * How much is waiting for an agent, with every answer it gets (`commands.ts`):
 *
 *   "[inbox] 3 messages pending, 1 from the human. Read them with the inbox tool
 *   when you finish the current step; acking is what clears them."
 *
 * A single one: "[inbox] 1 message pending, from the human. Read it with the inbox
 * tool when you finish the current step; acking is what clears it." With none from
 * the human, "[inbox] 3 messages pending. Read them …"
 *
 * ONLY THE NUMBERS, never a text (ruled 2026-12-29): it stands under an answer that
 * is about something else, so it is always as short as this.
 *
 * ── THE ANNOUNCEMENT ──
 *
 * What reaches a session by itself (`notifier.ts`):
 *
 *   "3 messages pending, at least one from the human. Read with the inbox tool;
 *   acking is what clears them."
 *
 * A single one: "1 message pending, from the human. Read with the inbox tool; acking
 * is what clears it." With none from the human, "3 messages pending. Read …"
 *
 * What the types cannot enforce, and what does: that every kind with a recipient
 * has a text, whose words stand where, that nothing but the names and the moment
 * comes from outside the event, and what the inbox line and the announcement say are
 * held by `messages.conformance.test.ts`.
 */

import type { AckCode, FetchedEvent, MailboxCounts } from './mailbox.ts'
import type { AnnounceEffect } from './notifier.ts'
import type { TaskMoment } from './tasks.ts'
import type { AgentName, AgentRole, Time } from './vocabulary.ts'

export type Message = {
  /** The event's, for `ack` together with the code. */
  id: number
  /** When it happened. For the human's words, when they were sent (`sentAt`), not
   *  when the bridge brought them. */
  time: Time
  /** The task whose stream the event is on. Not what another dojo names. */
  taskId?: number
  code: AckCode
  /** Jean's sentence for this reader. */
  text: string
  /** Somebody else's words, unchanged. */
  quote?: string
  /** Paths of the files that came with a message. */
  files?: readonly string[]
}

/** Names, and nothing else: there is no way to ask how a task stands now. */
export type MessageNames = {
  titleOf: (taskId: number) => string | undefined
  orchestrator: AgentName | undefined
  roleOf: (name: AgentName) => AgentRole | undefined
}

/** `export const messages: MessagesContract`, src/domain/messages/. */
export type MessagesContract = {
  /** What one event of the reader's mailbox says to it. `moment` is
   *  `tasks.momentOf` this event. `untold`: what was wrong if it can't be told in
   *  full, for whoever looks for the cause. The agent doesn't get it. */
  messageFor: (
    mail: FetchedEvent,
    reader: AgentName,
    names: MessageNames,
    moment: TaskMoment | undefined,
  ) => { message: Message; untold?: string }

  /** The inbox line. Undefined when nothing is pending. */
  lineFor: (counts: MailboxCounts) => string | undefined
  /** The words of an announcement. There is none about nothing. */
  announcementFor: (announced: Pick<AnnounceEffect, 'pendingCount' | 'hasBlocking'>) => string
}
