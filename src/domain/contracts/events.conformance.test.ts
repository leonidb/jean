/** Events conformance: the executable form of `events.ts`. All events are made up. */

import { afterEach, describe, expect, test } from 'bun:test'
import { events } from '../events/index.ts'
import { FORMAT } from './events.ts'
import type { StoredEvent } from './vocabulary.ts'

type Written = Pick<StoredEvent, 'type' | 'stream' | 'data'>

const TS = '2026-03-04T10:42:15.120Z'

/** An event of format 1, frozen: a translation that changes its input throws. */
function old({ type, stream, data }: Written): StoredEvent {
  return Object.freeze({ id: 41, ts: TS, type, stream, data: Object.freeze(data) })
}

const read = (written: Written): Written => {
  const { type, stream, data } = events.upToDate(old(written))
  return { type, stream, data }
}

// ── One line for each older form ─────────────────────────────────

const TRANSLATIONS: { name: string; was: Written; is: Written }[] = [
  {
    name: 'the three fields of a waiting task have new names',
    was: {
      type: 'task-status',
      stream: 'task-12',
      data: {
        from: 'in-progress',
        to: 'waiting',
        actor: 'sensei',
        blockedOn: 'human',
        blockedNote: 'which logo',
        resumeAt: '2026-03-09T08:00:00.000Z',
      },
    },
    is: {
      type: 'task-status',
      stream: 'task-12',
      data: {
        from: 'in-progress',
        to: 'waiting',
        actor: 'sensei',
        waitingFor: 'human',
        waitingNote: 'which logo',
        waitingUntil: '2026-03-09T08:00:00.000Z',
      },
    },
  },
  {
    name: 'a park that was moved is a change from waiting to waiting',
    was: {
      type: 'task-blocked',
      stream: 'task-12',
      data: { blockedOn: 'external', note: 'the review', actor: 'sensei', resumeAt: '2026-03-09T08:00:00.000Z' },
    },
    is: {
      type: 'task-status',
      stream: 'task-12',
      data: {
        from: 'waiting',
        to: 'waiting',
        actor: 'sensei',
        waitingFor: 'external',
        waitingNote: 'the review',
        waitingUntil: '2026-03-09T08:00:00.000Z',
      },
    },
  },
  {
    name: 'a task that was parked on the sensei still says so',
    was: { type: 'task-blocked', stream: 'task-12', data: { blockedOn: 'sensei' } },
    is: { type: 'task-status', stream: 'task-12', data: { from: 'waiting', to: 'waiting', waitingFor: 'sensei' } },
  },
  {
    name: 'a new agent on a task is a new owner, and who had it stays unknown',
    was: { type: 'task-updated', stream: 'task-12', data: { agent: 'builder', actor: 'sensei' } },
    is: { type: 'task-handed', stream: 'task-12', data: { agent: 'builder', actor: 'sensei' } },
  },
  {
    name: 'a new agent and a new description stay one event',
    was: {
      type: 'task-updated',
      stream: 'task-12',
      data: { agent: 'builder', description: 'Only the form', actor: 'sensei' },
    },
    is: {
      type: 'task-handed',
      stream: 'task-12',
      data: { agent: 'builder', description: 'Only the form', actor: 'sensei' },
    },
  },
  {
    name: 'a revert is a change of the status',
    was: { type: 'task-reverted', stream: 'task-12', data: { from: 'done', to: 'in-progress', actor: 'sensei' } },
    is: { type: 'task-status', stream: 'task-12', data: { from: 'done', to: 'in-progress', actor: 'sensei' } },
  },
  {
    name: 'a reply is a message without a recipient',
    was: { type: 'reply', stream: 'agent-builder', data: { agent: 'builder', text: 'The form is ready' } },
    is: { type: 'send', stream: 'agent-builder', data: { from: 'builder', text: 'The form is ready', queued: true } },
  },
  {
    name: 'a reply of the human keeps when it was sent, and its number there',
    was: {
      type: 'reply',
      stream: 'agent-chat',
      data: { agent: 'chat', text: 'Which logo?', sentAt: Date.UTC(2026, 2, 4, 10, 40), sourceId: '77' },
    },
    is: {
      type: 'send',
      stream: 'agent-chat',
      data: { from: 'chat', text: 'Which logo?', sentAt: '2026-03-04T10:40:00.000Z', sourceId: '77', queued: true },
    },
  },
  {
    name: 'an agent that was down is a report about it',
    was: {
      type: 'agent-down',
      stream: 'system',
      data: { subject: 'builder', to: 'sensei', quietMinutes: 35, text: 'builder is down', queued: true },
    },
    is: {
      type: 'worker-status',
      stream: 'system',
      data: { agent: 'builder', status: 'down', quietMinutes: 35, queued: true },
    },
  },
  {
    name: 'a report that nobody was sent stays one that nobody was sent',
    was: {
      type: 'agent-down',
      stream: 'system',
      data: { subject: 'builder', quietMinutes: 35, text: 'builder is down' },
    },
    is: { type: 'worker-status', stream: 'system', data: { agent: 'builder', status: 'down', quietMinutes: 35 } },
  },
  {
    name: 'the number of a task is a number, in its stream too',
    was: { type: 'send', stream: 'task-012', data: { from: 'sensei', agent: 'builder', text: 'go', taskId: '012' } },
    is: { type: 'send', stream: 'task-12', data: { from: 'sensei', agent: 'builder', text: 'go', taskId: 12 } },
  },
  {
    name: 'several numbers too, and text among them that is no number is left out',
    was: {
      type: 'agent-probe',
      stream: 'agent-builder',
      data: { agent: 'builder', quietMinutes: 30, taskIds: ['007', 'the form', '230'] },
    },
    is: {
      type: 'agent-probe',
      stream: 'agent-builder',
      data: { agent: 'builder', quietMinutes: 30, taskIds: [7, 230] },
    },
  },
  {
    name: 'a task number that is no number is left out, and such a stream stays',
    was: { type: 'memory', stream: 'task-the-form', data: { agent: 'builder', text: 'x', taskId: '12 and 15' } },
    is: { type: 'memory', stream: 'task-the-form', data: { agent: 'builder', text: 'x' } },
  },
  {
    name: 'a kind that Jean no longer knows keeps its data, but for the task number',
    was: { type: 'long-gone', stream: 'task-007', data: { taskId: '007', note: 'kept' } },
    is: { type: 'long-gone', stream: 'task-7', data: { taskId: 7, note: 'kept' } },
  },
  {
    name: 'a time with another offset is the same moment in UTC',
    was: { type: 'trigger-created', stream: 'triggers', data: { id: 'once', at: '2026-03-09T09:30:00+01:00' } },
    is: { type: 'trigger-created', stream: 'triggers', data: { id: 'once', at: '2026-03-09T08:30:00.000Z' } },
  },
  {
    name: 'text that is no time is left out',
    was: { type: 'trigger-created', stream: 'triggers', data: { id: 'once', at: 'tomorrow' } },
    is: { type: 'trigger-created', stream: 'triggers', data: { id: 'once' } },
  },
]

/** What the modules behind the translation still read themselves. */
const LEFT_ALONE: { name: string; was: Written }[] = [
  {
    name: 'the queue a task was created in',
    was: { type: 'task-created', stream: 'task-12', data: { title: 'T', description: '', queue: 'builder' } },
  },
  {
    name: 'the old status `assigned`',
    was: { type: 'task-status', stream: 'task-12', data: { from: 'todo', to: 'assigned', actor: 'sensei' } },
  },
  {
    name: 'an update without a new agent',
    was: { type: 'task-updated', stream: 'task-12', data: { description: 'Only the form', actor: 'sensei' } },
  },
  {
    name: 'an ack without a caller',
    was: { type: 'ack', stream: 'system', data: { eventIds: [3, 4] } },
  },
  { name: 'an event without data', was: { type: 'long-gone', stream: 'system', data: null } },
]

describe('an event of format 1 is read in the current format', () => {
  for (const { name, was, is } of TRANSLATIONS) test(name, () => expect(read(was)).toEqual(is))
  for (const { name, was } of LEFT_ALONE) test(`unchanged: ${name}`, () => expect(read(was)).toEqual(was))

  test('it keeps its id, its time and the number it was written with', () => {
    for (const { was } of TRANSLATIONS) {
      const now = events.upToDate(old(was))
      expect({ id: now.id, ts: now.ts, format: now.format }).toEqual({ id: 41, ts: TS, format: undefined })
    }
  })

  test('translating it twice changes nothing', () => {
    for (const { was } of [...TRANSLATIONS, ...LEFT_ALONE]) {
      const once = events.upToDate(old(was))
      expect(events.upToDate(once)).toEqual(once)
    }
  })
})

describe('a time without an offset is in this machine’s time zone', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone ?? 'Etc/UTC'
  })

  test('the same text is another moment on another machine', () => {
    const parked = (): unknown =>
      read({ type: 'task-blocked', stream: 'task-12', data: { blockedOn: 'human', resumeAt: '2026-03-09T09:00' } }).data
    process.env.TZ = 'Asia/Tokyo'
    expect(parked()).toMatchObject({ waitingUntil: '2026-03-09T00:00:00.000Z' })
    process.env.TZ = 'America/New_York'
    expect(parked()).toMatchObject({ waitingUntil: '2026-03-09T13:00:00.000Z' })
  })
})

describe('the number decides, never what an event looks like', () => {
  test('an event of the current format or a newer one is left as it is', () => {
    for (const format of [FORMAT, FORMAT + 1]) {
      for (const { was } of TRANSLATIONS) {
        const event = { ...old(was), format }
        expect(events.upToDate(event)).toEqual(event)
      }
    }
  })
})

describe('a log from a newer Jean', () => {
  const log = (...formats: (number | undefined)[]): StoredEvent[] =>
    formats.map((format, i) => ({
      id: i + 1,
      ts: TS,
      type: 'start',
      stream: 'system',
      data: {},
      ...(format && { format }),
    }))

  test('is found by the highest number, wherever it stands', () => {
    expect(events.newerFormat(log(undefined, FORMAT + 2, FORMAT + 1, FORMAT, undefined))).toBe(FORMAT + 2)
  })

  test('older formats and the current one, in any order, are no newer log', () => {
    expect(events.newerFormat(log(FORMAT, undefined, FORMAT))).toBeUndefined()
    expect(events.newerFormat([])).toBeUndefined()
  })
})
