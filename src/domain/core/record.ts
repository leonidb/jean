/** What `get_task` and `search` take from the log, beyond the state. */

import type { TaskAnswer } from '../contracts/commands.ts'
import type { Outside } from '../contracts/core.ts'
import type { SearchDoc } from '../contracts/knowledge.ts'
import {
  type AgentName,
  type MemoryData,
  type SendData,
  type StoredEvent,
  type TaskCommentData,
  type TaskHandedData,
  taskStream,
} from '../contracts/vocabulary.ts'
import { knowledge } from '../knowledge/index.ts'
import { isName } from '../names.ts'
import { tasks } from '../tasks/index.ts'
import { roleOf, type Whole } from './state.ts'

/** Without what isn't folded yet, or an answer would know more than the state. */
export function logUpTo(state: Whole, { log }: Outside): readonly StoredEvent[] {
  if (log === undefined) throw new Error('This call needs the log.')
  return log.filter(({ id }) => id <= state.after)
}

/** The notes of hand-backs are among them. */
export const commentsIn = (log: readonly StoredEvent[]): TaskAnswer['comments'] =>
  log.flatMap(({ id, ts: time, type, data }) => {
    if (type !== 'task-comment' && type !== 'task-handed') return []
    const said = (data ?? {}) as Partial<TaskCommentData> & TaskHandedData
    const [agent, text] = type === 'task-comment' ? [said.agent, said.text] : [said.actor, said.note]
    return isName(agent) && isName(text) ? [{ id, time, agent, text }] : []
  })

export const messagesIn = (log: readonly StoredEvent[]): NonNullable<TaskAnswer['messages']> =>
  log.flatMap(({ id, ts, type, data }) => {
    if (type !== 'send') return []
    const { from, agent: to, text, sentAt: time = ts } = (data ?? {}) as SendData
    return isName(from) && isName(text) ? [{ id, time, from, to, text }] : []
  })

const memoriesIn = (log: readonly StoredEvent[]) =>
  log.flatMap(({ id, ts: time, type, data }) => {
    if (type !== 'memory') return []
    const { agent, text, taskId } = (data ?? {}) as MemoryData
    return isName(agent) && isName(text) ? [{ id, time, agent, text, taskId }] : []
  })

/** Everything but the wiki's pages. */
export function searchDocs(state: Whole, outside: Outside): SearchDoc[] {
  const log = logUpTo(state, outside)
  const { consolidatedThrough = 0 } = outside
  const byStream = Object.groupBy(log, ({ stream }) => stream)
  const isHuman = (name: AgentName | undefined) => name !== undefined && roleOf(state, name) === 'user'
  return [
    ...knowledge.memoryDocs(memoriesIn(log).filter(({ id }) => id > consolidatedThrough)),
    ...knowledge.taskDocs(
      tasks.all(state.tasks).map(({ id, title, description }) => {
        const comments = commentsIn(byStream[taskStream(id)] ?? [])
        return { id, title, description, comments: comments.map(({ text }) => text) }
      }),
    ),
    ...knowledge.channelDocs(
      messagesIn(log)
        .filter(({ from, to }) => isHuman(from) || isHuman(to))
        .map(({ time, from, text }) => ({ time, from: isHuman(from) ? 'human' : from, text })),
    ),
  ]
}
