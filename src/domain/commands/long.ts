/** The answers that can be long. What doesn't fit is left out whole (`contracts/commands.ts`). */

import { ANSWER_LIMIT, type CommandsContract, type InboxAnswer, type TaskInList } from '../contracts/commands.ts'
import type { Task } from '../contracts/tasks.ts'
import { howLong, timeWords } from '../words.ts'
import { dayWords } from './days.ts'

/** The first parts, as many as there is room for. The very first comes however long it is. */
function fitting<Part>(parts: readonly Part[], room: number, sizeOf: (part: Part) => number): readonly Part[] {
  let left = room
  const end = parts.findIndex((part, i) => {
    left -= sizeOf(part)
    return left < 0 && i > 0
  })
  return end === -1 ? parts : parts.slice(0, end)
}

/** With the comma after it. */
const sizeInJson = (part: unknown): number => JSON.stringify(part).length + 1
const roomBeside = (rest: object): number => ANSWER_LIMIT - JSON.stringify(rest).length

/** Without the fields that are undefined. */
const compact = <T extends object>(fields: T): T =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T
const orNone = (n: number): number | undefined => (n === 0 ? undefined : n)

// ── Tasks ────────────────────────────────────────────────────────

const isClosed = ({ status }: Task): boolean => status === 'done' || status === 'cancelled'

function lineOf(task: Task, now: number): string {
  const { id, title, status, statusSince, owner, waitingFor, waitingUntil, lastEventAt } = task
  const until = waitingUntil === undefined ? '' : ` until ${timeWords(waitingUntil)}`
  const parts = [
    `${id} "${title}": ${status} since ${dayWords(statusSince, now)}`,
    owner === undefined ? 'no owner' : `owner ${owner}`,
    ...(waitingFor === undefined ? [] : [`waits for ${waitingFor}${until}`]),
    `last event ${dayWords(lastEventAt, now)}`,
  ]
  return parts.join(', ')
}

const inList = ({ id, title, status, statusSince, owner, waitingFor, waitingUntil, lastEventAt }: Task): TaskInList =>
  compact({ id, title, status, statusSince, owner, waitingFor, waitingUntil, lastEventAt })

export const listTasks: CommandsContract['listTasks'] = (tasks, { status, owner }, now) => {
  const theirs = owner === undefined ? tasks : tasks.filter((task) => task.owner === owner)
  const found = theirs
    .filter((task) => (status === undefined ? !isClosed(task) : task.status === status))
    .sort((a, b) => Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt) || b.id - a.id)
  const closed = status === undefined ? theirs.filter(isClosed).length : 0

  const notFitting = (n: number) => `${n} more didn't fit.`
  const last = closed === 0 ? [] : [`${closed} closed left out.`]
  const room = ANSWER_LIMIT - [notFitting(found.length), ...last].join('\n').length
  const lines = fitting(
    found.map((task) => lineOf(task, now)),
    room,
    (line) => line.length + 1,
  )
  const more = found.length - lines.length
  const text = [...(found.length === 0 ? ['No tasks.'] : lines), ...(more === 0 ? [] : [notFitting(more)]), ...last]
  return { text: text.join('\n'), tasks: found.slice(0, lines.length).map(inList), ...(more > 0 && { more }) }
}

export const getTask: CommandsContract['getTask'] = (task, about, before = Number.POSITIVE_INFINITY) => {
  const { id, title, status, statusSince, owner, previousOwners, description, lastEventAt } = task
  const { waitingFor, waitingNote, waitingUntil } = task
  const comments = about.comments.filter((comment) => comment.id < before)
  const messages = about.messages?.filter((message) => message.id < before)
  const answerWith = (from: number) => {
    const newComments = comments.filter((comment) => comment.id >= from)
    const newMessages = messages?.filter((message) => message.id >= from)
    return compact({
      ...{ id, title, status, statusSince, owner, previousOwners, waitingFor, waitingNote, waitingUntil, description },
      playbook: about.playbook,
      subscribers: about.subscribers,
      lastEventAt,
      comments: newComments,
      olderComments: orNone(comments.length - newComments.length),
      messages: newMessages,
      olderMessages: orNone((messages?.length ?? 0) - (newMessages?.length ?? 0)),
    })
  }
  const newestFirst = [...comments, ...(messages ?? [])].sort((a, b) => b.id - a.id)
  const oldest = fitting(newestFirst, roomBeside(answerWith(Number.POSITIVE_INFINITY)), sizeInJson).at(-1)
  return answerWith(oldest?.id ?? 0)
}

// ── Results and messages ─────────────────────────────────────────

/** The parts that fit into this answer, and how many more there are. */
function cut<Part>(parts: readonly Part[], empty: object, alreadyLeftOut = 0) {
  const kept = fitting(parts, roomBeside({ ...empty, more: parts.length + alreadyLeftOut }), sizeInJson)
  return { kept, more: orNone(parts.length - kept.length + alreadyLeftOut) }
}

export const fitSearch: CommandsContract['fitSearch'] = ({ results, more: alreadyLeftOut = 0 }) => {
  const { kept, more } = cut(results, { results: [] }, alreadyLeftOut)
  return compact({ results: kept, more })
}

export const inbox: CommandsContract['inbox'] = (mail): InboxAnswer => {
  if ('messages' in mail) {
    const { kept, more } = cut(mail.messages, { ...mail, messages: [] })
    return compact({ messages: kept, missing: mail.missing, more })
  }
  const lines = mail.summary.map(({ id, from, ageMs, text, quote }) =>
    compact({ id, from, age: howLong(Math.floor(ageMs / 60_000)), text, quote }),
  )
  const { kept, more } = cut(lines, { summary: [] })
  return compact({ summary: kept, more })
}

const WHY = { 'wrong-code': 'wrong code', missing: 'not in your mailbox' } as const

export const ack: CommandsContract['ack'] = ({ cleared, notCleared }, remaining) => ({
  cleared: cleared.length,
  remaining,
  ...(notCleared.length > 0 && { notCleared: notCleared.map(({ eventId, why }) => ({ id: eventId, why: WHY[why] })) }),
})
