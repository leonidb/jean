/** Event-log builder: append-only, ids monotonic from 1, timestamps from the
 *  injected clock. Produces plain StoredEvents — the same envelope real logs
 *  hold, so anything proven here is proven about the real shape. */

import { FORMAT } from '../contracts/events.ts'
import type { KindDataMap, KnownKind, StoredEvent } from '../contracts/vocabulary.ts'
import { events as eventFormat } from '../events/index.ts'
import type { Clock } from './clock.ts'

export type EventLog = {
  /** Append a known kind with its declared data shape, type-checked. */
  append: <K extends KnownKind>(kind: K, stream: string, data: KindDataMap[K]) => StoredEvent
  /** Append an arbitrary kind — logs are permanent and hold shapes newer and
   *  older than any census; the fold must survive them (vocabulary header). */
  appendRaw: (kind: string, stream: string, data: unknown) => StoredEvent
  /** Append an event of format 1, in its old form. The answer, and what `events`
   *  has, is the event as the store reads it. */
  appendOld: (kind: string, stream: string, data: unknown) => StoredEvent
  events: () => readonly StoredEvent[]
}

export function createLog(clock: Clock): EventLog {
  const events: StoredEvent[] = []
  let nextId = 1
  const next = (type: string, stream: string, data: unknown): StoredEvent => ({
    id: nextId++,
    ts: new Date(clock.now()).toISOString(),
    type,
    stream,
    data,
  })
  const add = (event: StoredEvent): StoredEvent => {
    events.push(event)
    return event
  }
  const appendRaw: EventLog['appendRaw'] = (...args) => add({ ...next(...args), format: FORMAT })
  return {
    append: (kind, stream, data) => appendRaw(kind, stream, data),
    appendRaw,
    appendOld: (...args) => add(eventFormat.upToDate(next(...args))),
    events: () => events,
  }
}
