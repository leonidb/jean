/** The format of the log's events, and how older ones are read (`contracts/events.ts`). */

import type { EventFormat } from '../../es/index.ts'
import { type EventsContract, FORMAT } from '../contracts/events.ts'
import { type StoredEvent, taskIdFromStream, taskStream } from '../contracts/vocabulary.ts'

type Fields = Record<string, unknown>
type Translated = Pick<StoredEvent, 'type'> & { data: Fields }

const isName = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** Read as format 1 was read then: text without an offset in this machine's zone. */
function timeOf(value: unknown): string | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString()
}

function taskNumberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined
}

/** `key` with its value as `read` gives it, under a new name if there is one. Left
 *  out if nothing can be read, and untouched if the event doesn't have it. */
function convert(data: Fields, key: string, read: (value: unknown) => unknown, name = key): Fields {
  if (!(key in data)) return data
  const { [key]: value, ...rest } = data
  const converted = read(value)
  return converted === undefined ? rest : { ...rest, [name]: converted }
}

const same = (value: unknown): unknown => value

function parkOf(data: Fields, note: string): Fields {
  const named = convert(convert(data, 'blockedOn', same, 'waitingFor'), note, same, 'waitingNote')
  return convert(named, 'resumeAt', timeOf, 'waitingUntil')
}

/** One entry for each kind that has an older form. */
const OLDER: Readonly<Record<string, (data: Fields) => Translated>> = {
  'task-status': (data) => ({ type: 'task-status', data: parkOf(data, 'blockedNote') }),
  'task-blocked': (data) => ({
    type: 'task-status',
    data: { from: 'waiting', to: 'waiting', ...parkOf(data, 'note') },
  }),
  'task-reverted': (data) => ({ type: 'task-status', data }),
  'task-updated': (data) => ({ type: isName(data.agent) ? 'task-handed' : 'task-updated', data }),
  reply: ({ agent, ...data }) => ({
    type: 'send',
    data: { ...convert(data, 'sentAt', timeOf), from: agent, queued: true },
  }),
  'agent-down': ({ subject, to: _to, text: _text, ...data }) => ({
    type: 'worker-status',
    data: { ...data, agent: subject, status: 'down' },
  }),
  'trigger-created': (data) => ({ type: 'trigger-created', data: convert(data, 'at', timeOf) }),
}

function withTaskNumbers(data: Fields): Fields {
  const numbers = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(taskNumberOf).filter((id) => id !== undefined) : undefined
  return convert(convert(data, 'taskId', taskNumberOf), 'taskIds', numbers)
}

function upToDate(event: StoredEvent): StoredEvent {
  if ((event.format ?? 1) >= FORMAT) return event
  const id = taskIdFromStream(event.stream)
  const stream = id === undefined ? event.stream : taskStream(id)
  if (typeof event.data !== 'object' || event.data === null) return { ...event, stream }
  const data = event.data as Fields
  const translated = Object.hasOwn(OLDER, event.type) ? OLDER[event.type]?.(data) : undefined
  return {
    ...event,
    stream,
    type: translated?.type ?? event.type,
    data: withTaskNumbers(translated?.data ?? data),
  }
}

export const events: EventsContract = {
  upToDate,
  newerFormat(log) {
    let highest = FORMAT
    for (const { format } of log) if (format !== undefined && format > highest) highest = format
    return highest > FORMAT ? highest : undefined
  },
}

/** What opens a dojo's log: the number for new events, and the translation of older ones. */
export const eventFormat: EventFormat = { number: FORMAT, upToDate }
