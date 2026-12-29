/** Resolution conformance: the executable form of the table in `resolution.ts`.
 *  All events are made up. */

import { describe, expect, test } from 'bun:test'
import { counted, createClock, createLog } from '../fixture/index.ts'
import { resolution } from '../resolution/index.ts'
import type { ResolutionContext } from './resolution.ts'
import type { AgentName, KindDataMap, KnownKind, StoredEvent } from './vocabulary.ts'

const SENSEI = 'sensei'
const BUILDER = 'builder'
const ARCHITECT = 'architect'
const TESTER = 'tester'
const HUMAN = 'human'

/** Task 12 has three subscribers, and any other task none. */
const ctx: ResolutionContext = {
  orchestrator: SENSEI,
  subscribersOf: (taskId) => (taskId === 12 ? [SENSEI, BUILDER, ARCHITECT] : []),
}

const log = createLog(createClock())
const readers = (event: StoredEvent, context = ctx) => [...resolution.resolve(event, context)].sort()

type Row<K extends KnownKind> = { stream?: string; data: KindDataMap[K]; to: AgentName[]; by?: AgentName }

/** One line for each kind, and the type asks for a line when a kind is added.
 *  `to` is who reads it, `by` who wrote it. */
const TABLE: { [K in KnownKind]: Row<K> } = {
  send: { data: { agent: BUILDER, from: SENSEI, text: 'go on', queued: true }, to: [BUILDER], by: SENSEI },

  // A task's events go to its subscribers but the one who wrote it.
  'task-created': {
    stream: 'task-12',
    data: { title: 't', description: '', actor: SENSEI },
    to: [ARCHITECT, BUILDER],
    by: SENSEI,
  },
  'task-handed': {
    stream: 'task-12',
    data: { agent: SENSEI, previousAgent: BUILDER, note: 'finished', actor: BUILDER },
    to: [ARCHITECT, SENSEI],
    by: BUILDER,
  },
  'task-status': {
    stream: 'task-12',
    data: { from: 'todo', to: 'in-progress', actor: SENSEI },
    to: [ARCHITECT, BUILDER],
    by: SENSEI,
  },
  'task-updated': { stream: 'task-12', data: { title: 'T', actor: SENSEI }, to: [ARCHITECT, BUILDER], by: SENSEI },
  // From one who isn't subscribed.
  'task-comment': {
    stream: 'task-12',
    data: { agent: TESTER, role: 'worker', text: 'I saw this too' },
    to: [ARCHITECT, BUILDER, SENSEI],
    by: TESTER,
  },
  'task-subscribed': {
    stream: 'task-12',
    data: { agent: TESTER, actor: SENSEI, queued: true },
    to: [TESTER],
    by: SENSEI,
  },
  'task-unsubscribed': { stream: 'task-12', data: { agent: TESTER, actor: SENSEI }, to: [], by: SENSEI },

  // Jean's own, for the sensei.
  'task-due': { stream: 'task-12', data: { waitingUntil: '2026-03-09T08:00:00.000Z' }, to: [SENSEI] },
  'task-reminder': { data: { to: SENSEI, taskIds: [12], queued: true }, to: [SENSEI] },
  'worker-status': { data: { agent: BUILDER, status: 'down', queued: true }, to: [SENSEI] },
  register: { data: { agent: BUILDER, role: 'worker', idle: true, queued: true }, to: [SENSEI] },
  disconnect: { data: { agent: BUILDER }, to: [SENSEI] },
  'wiki-consolidated': { data: { pagesUpdated: 3, queued: true }, to: [SENSEI] },

  // For the agent they name.
  'agent-probe': { data: { agent: BUILDER, quietMinutes: 30, probeKind: 'stuck', queued: true }, to: [BUILDER] },
  greet: { data: { agent: SENSEI, queued: true }, to: [SENSEI] },
  'trigger-fired': { data: { triggerId: 'tr1', agent: BUILDER, prompt: 'sweep' }, to: [BUILDER] },

  // For nobody.
  ack: { data: { eventIds: [1] }, to: [] },
  nudge: { data: { pendingCount: 3 }, to: [] },
  'agent-idle': { data: { agent: BUILDER, role: 'worker' }, to: [] },
  memory: { data: { agent: BUILDER, role: 'worker', text: 'learned' }, to: [], by: BUILDER },
  start: { data: { port: 4100 }, to: [] },
  'permission-request': { data: { agent: BUILDER, tool: 'Bash', input: {} }, to: [] },
  'trigger-created': { data: { id: 'tr1', agent: BUILDER, prompt: 'sweep', actor: SENSEI }, to: [], by: SENSEI },
  'trigger-updated': { data: { id: 'tr1', status: 'disabled' }, to: [] },
  'trigger-removed': { data: { id: 'tr1' }, to: [] },
  'playbook-created': { data: { id: 'build', content: 'c', hash: 'h' }, to: [] },
  'playbook-updated': { data: { id: 'build', content: 'd', hash: 'i', prevHash: 'h' }, to: [] },
  'playbook-removed': { data: { id: 'build', lastHash: 'i' }, to: [] },
  'headless-completed': {
    data: { triggerId: 'tr1', role: 'librarian', exitCode: 0, durationMs: 5, timedOut: false },
    to: [],
  },
}

const rows = Object.entries(TABLE) as [KnownKind, Row<KnownKind>][]
const eventOf = ([kind, { stream = 'system', data }]: (typeof rows)[number]) => log.appendRaw(kind, stream, data)

describe('who reads what', () => {
  test('every kind goes to whom the table says, and knows who wrote it', () => {
    for (const row of rows) {
      const [kind, { to, by }] = row
      const event = eventOf(row)
      expect(readers(event), `who reads ${kind}`).toEqual(to)
      expect(resolution.authorOf(event), `who wrote ${kind}`).toBe(by as AgentName)
    }
  })

  test('nobody reads what they wrote', () => {
    const own = [
      log.append('send', 'agent-builder', { agent: BUILDER, from: BUILDER, text: 'note to self', queued: true }),
      log.append('task-subscribed', 'task-12', { agent: SENSEI, actor: SENSEI, queued: true }),
      log.append('task-comment', 'task-12', { agent: BUILDER, role: 'worker', text: 'halfway' }),
    ]
    expect(own.map((event) => readers(event))).toEqual([[], [], [ARCHITECT, SENSEI]])
  })

  test('nor is anyone told of their own arrival or departure', () => {
    const own = [
      log.append('register', 'agent-sensei', { agent: SENSEI, role: 'sensei', idle: true, queued: true }),
      log.append('disconnect', 'agent-sensei', { agent: SENSEI }),
    ]
    for (const event of own) {
      expect(readers(event), event.type).toEqual([])
      // It goes by the seat, not by the role: to another sensei it is news.
      expect(readers(event, { ...ctx, orchestrator: 'sensei-two' }), event.type).toEqual(['sensei-two'])
    }
  })

  test('the human, a script and Jean are no author, so everyone subscribed reads what they change', () => {
    for (const actor of ['cli', 'api', 'infra']) {
      const event = log.append('task-status', 'task-12', { from: 'todo', to: 'done', actor })
      expect(resolution.authorOf(event), actor).toBeUndefined()
      expect(readers(event), actor).toEqual([ARCHITECT, BUILDER, SENSEI])
    }
    const said = log.append('send', 'agent-builder', { agent: BUILDER, from: 'cli', text: 'hello', queued: true })
    expect(resolution.authorOf(said)).toBeUndefined()
    const human = log.append('send', 'agent-human', {
      agent: SENSEI,
      from: HUMAN,
      text: 'how is it going',
      queued: true,
    })
    expect(resolution.authorOf(human)).toBe(HUMAN)
  })

  test('a trigger that starts a run of its own has no reader', () => {
    const event = log.append('trigger-fired', 'triggers', {
      triggerId: 'tr2',
      agent: 'librarian',
      prompt: 'consolidate',
      kind: 'headless',
    })
    expect(readers(event)).toEqual([])
  })
})

describe('who reads nothing', () => {
  test('without `queued`, a kind that wasn’t always mail is history', () => {
    const flagged = rows.filter(([, { data }]) => 'queued' in data)
    for (const [kind, { stream = 'system', data }] of flagged) {
      const { queued: _, ...rest } = data as { queued?: true }
      expect(readers(log.appendRaw(kind, stream, rest)), kind).toEqual([])
    }
    counted('kinds with the flag', flagged.length, 8)
  })

  test('without a sensei on record, what is for the sensei goes to nobody else', () => {
    const forSensei = rows.filter(
      ([kind, { to }]) => to.includes(SENSEI) && !kind.startsWith('task-') && kind !== 'greet',
    )
    for (const row of [...forSensei, ...rows.filter(([kind]) => kind === 'task-due' || kind === 'task-reminder')]) {
      expect(readers(eventOf(row), { ...ctx, orchestrator: undefined }), row[0]).toEqual([])
    }
    counted('kinds for the sensei', forSensei.length, 4)
  })

  test('an event that nobody can read, or about a task that nobody follows, goes to nobody', () => {
    const strange = [
      log.appendRaw('from-a-newer-jean', 'system', { agent: BUILDER, queued: true }),
      log.appendRaw('constructor', 'system', {}),
      log.appendRaw('register', 'agent-x', { role: 'worker', queued: true }),
      log.appendRaw('disconnect', 'agent-x', { agent: 42 }),
      log.appendRaw('agent-probe', 'system', { queued: true }),
      log.appendRaw('send', 'system', null),
      log.append('task-comment', 'task-9', { agent: TESTER, role: 'worker', text: 'hello' }),
      log.append('task-comment', 'task-one', { agent: TESTER, role: 'worker', text: 'hello' }),
    ]
    for (const event of strange) expect(readers(event), `${event.type} on ${event.stream}`).toEqual([])
  })
})

describe('format 1', () => {
  test('a reply and a report that an agent was down go to the sensei', () => {
    const reply = log.appendOld('reply', 'task-012', { agent: BUILDER, text: 'finished' })
    expect(readers(reply)).toEqual([SENSEI])
    expect(resolution.authorOf(reply)).toBe(BUILDER)
    expect(readers(reply, { ...ctx, orchestrator: undefined })).toEqual([])
    const down = { subject: BUILDER, to: SENSEI, quietMinutes: 90, text: 'down' }
    expect(readers(log.appendOld('agent-down', 'system', { ...down, queued: true }))).toEqual([SENSEI])
    expect(readers(log.appendOld('agent-down', 'system', down))).toEqual([])
  })
})
