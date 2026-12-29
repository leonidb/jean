/**
 * The HTTP contract: how a session, a page of one's own, the command line and another
 * dojo reach the server. What can be asked, and every word of an answer, is in
 * `commands.ts`.
 *
 * ── WHO CALLS ──
 *
 *   x-jean-agent     the caller's name, percent-encoded. The command line is `cli`. A
 *                    call without a name is other tooling of the human's. Both may do
 *                    everything and have no mailbox
 *   x-jean-version   the caller's version of Jean. A call with a name and without a
 *                    version comes from an old plugin (`commands.ts`)
 *
 * A name in the body or the query is never the caller's: in `POST /send` `from` is
 * who wrote the message, and in `/permissions` `agent` is who is asked about.
 *
 * ── THE ANSWER ──
 *
 * It is JSON. Done or read: 200, with the fields of `data` and `text` beside them,
 * whichever there are (`Answer`, `core.ts`). So `GET /tasks/12` is a `TaskAnswer`,
 * and `GET /tasks` has `text`, `tasks` and `more`. Otherwise `HttpError`:
 *
 *   400  the call itself is wrong: a field, a value, a tool that only the sensei has,
 *        a body that is no JSON object: "`body` is a JSON object."
 *   404  there is no such task, trigger or playbook, or no such address: "There is no
 *        POST /commands/creat_task."
 *   409  every other refusal: not as things stand
 *   426  the caller's Jean is older than the server
 *   503  Jean couldn't do it, since its log can't be written or the wiki can't be
 *        read. "Jean couldn't finish this: ENOSPC: no space left on device. Try
 *        again."
 *
 * ── THE ADDRESSES ──
 *
 * Those of the tools are in `commands.ts`. Beside them:
 *
 *   POST /send                    `HttpSend`. Checked and answered like the tool, with
 *                                 the address in the place of its name: "/send needs
 *                                 `from`, `to` and `text`."
 *   GET  /                        which dojo's server this is
 *   GET  /status                  the same, and how much is going on
 *   GET  /agents                  `{ agents: AgentRow[] }`, who is connected
 *   GET  /board                   `{ tasks: Task[] }`, every task
 *   GET  /history                 `{ events }`, in the current format. `taskId` or
 *                                 `stream`, `last`, `raw` for the events as they are
 *                                 stored, `diagnostics` for permission requests too
 *   GET  /playbooks, /playbooks/<id>
 *   GET  /permissions             `agent`
 *   GET  /triggers, /triggers/<id>, POST /triggers, /triggers/<id>/fire,
 *   PATCH and DELETE /triggers/<id>
 *   GET  /context/recent          `RecentMemories`, those that aren't in the wiki yet.
 *                                 `since`: those after this event instead. `limit`:
 *                                 the newest ones
 *   POST /context/consolidated    the nightly run's report
 *
 * ── THE WEBSOCKET ──
 *
 * `/ws` says that somebody is there. The first frame is `register`, and the answer
 * `registered` or `error`. After that only the server speaks: `deliver` brings an
 * agent its announcements, which are from `infra`, and a chat each message to it,
 * whole, since a chat has no mailbox.
 *
 * An `error` says why, in words, and the server closes the connection after it. It
 * comes for a session that is refused, and for any frame that isn't a `register`:
 * "Only `register` goes over the WebSocket. Everything else goes over HTTP." What was
 * in it would otherwise be lost, and nobody would know.
 *
 * A PAGE OF ONE'S OWN is a chat like any other: it registers with a version and the
 * role `user`, shows what is delivered, and sends with `POST /send`, where `from` is
 * its name.
 *
 * ── THE PLUGIN ──
 *
 * What an agent sees of all this. The plugin decides nothing: it lists the tools of the
 * agent's role, sends each call with its fields as they are to the tool's address, and
 * shows the answer: `text` if there is one, otherwise the JSON, and for a refusal
 * `error`, marked as an error. The inbox line comes after it, as a paragraph of its
 * own. Only what `infra` answers is cut, after 48,000 characters, and says so:
 * "[truncated: 1200 more characters]"
 *
 * A call that gets no answer is an error too:
 *
 *   no server running     "Jean isn't running for this dojo, so nothing was done.
 *                         `jean infra start` starts it."
 *   the answer never came "Jean didn't answer: <reason>. Look whether it was done
 *                         before you try again."
 *   a refused session     the reason from the `error` frame, on every call. A second
 *                         session of the same name would otherwise read the mail of the
 *                         first
 *
 * `infra` has no address of its own, so what is wrong with its own fields the plugin
 * says itself, without an inbox line.
 *
 * ANY OTHER SESSION NOTICES NOTHING OF JEAN. The plugin is loaded into every session of
 * Claude Code on the machine, also into one that only happens to be in an agent's
 * folder. Without `JEAN_AGENT`, which `jean agent start` sets, it has no tools and no
 * instructions, and never registers.
 *
 * An agent's registers when its client is ready to hear, or after half a minute without a
 * sign of that, and again, with the same `sessionId`, whenever the connection was
 * lost, but never after an `error`.
 *
 * What the types cannot enforce, and what does: the shell's own tests,
 * `src/adapter/http.test.ts` and `sessions.test.ts`, and `src/channel/plugin.test.ts`.
 */

import type { AgentName, AgentRole, MemoryData, Time } from './vocabulary.ts'

export type HttpError = {
  /** The reason, in words, and what to do instead. */
  error: string
  /** The `kind` of the refusal, if it has one. */
  refusal?: string
}

export type HttpSend = {
  /** Who wrote it: a chat, another dojo, or a reserved name (`agents.ts`). */
  from: AgentName
  to: AgentName
  text: string
  /** Each dojo numbers its own tasks. So it isn't passed on to another dojo, and what
   *  another dojo gives here is ignored, whatever it is. */
  taskId?: number
  files?: readonly string[]
}

export type AgentRow = {
  name: AgentName
  role: AgentRole
  /** Its last call. Absent if it made none since it connected: connecting is none. */
  lastCallAt?: Time
  /** How many tasks it has in progress. */
  openTasks: number
  /** How many messages wait for it. */
  pending: number
  /** Only for the bridge: how the connection to its chat is. */
  transport?: unknown
  /** Only for another dojo: whether a message would be tried. */
  peer?: { reachable: boolean }
}

export type RecentMemories = {
  /** How far the wiki is: the last event whose memory is in it, 0 for none. */
  cursor: { lastEventId: number }
  events: readonly ({ id: number; ts: Time } & MemoryData)[]
}

export type FrameIn = {
  type: 'register'
  agent: AgentName
  /** Another dojo is reached over HTTP, and the librarian runs without a session. */
  role: Exclude<AgentRole, 'peer' | 'librarian'>
  version: string
  /** The same one after a lost connection, so that it takes its own place again. */
  sessionId?: string
  /** A chat that shows files. */
  takesFiles?: true
}

export type FrameOut =
  | { type: 'registered'; agent: AgentName }
  | { type: 'deliver'; from: AgentName; text: string; taskId?: number; files?: readonly string[] }
  | { type: 'error'; message: string }
