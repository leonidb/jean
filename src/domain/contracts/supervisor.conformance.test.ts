/** Supervisor conformance: the daily list, the time of a waiting task, and what
 *  happens when an agent goes quiet. */

import { describe, expect, test } from 'bun:test'
import { createClock, createLog } from '../fixture/index.ts'
import { supervisor } from '../supervisor/index.ts'
import type { SupervisedAgentFacts, SupervisedTaskFacts, SupervisorConfig, SupervisorView } from './supervisor.ts'
import type { AgentRole, WorkerStatusData } from './vocabulary.ts'

const SENSEI = 'sensei'
const BUILDER = 'builder'
const ARCHITECT = 'architect'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.parse('2026-03-04T09:00:00.000Z')

const CONFIG: SupervisorConfig = {
  dailyReminderMs: DAY,
  stuckAfterMs: 30 * MINUTE,
  probeTimeoutMs: 5 * MINUTE,
  senseiReminderMs: 10 * MINUTE,
  idlePingAfterMs: DAY,
}

const decide = (view: Partial<SupervisorView>) =>
  supervisor.decide({ now: NOW, orchestrator: SENSEI, tasks: [], agents: [], listUnread: false, ...view }, CONFIG)

/** An open task that nothing has happened to for two days. */
const old = (id: number, over: Partial<SupervisedTaskFacts> = {}): SupervisedTaskFacts => ({
  id,
  status: 'in-progress',
  owner: BUILDER,
  lastEventAtMs: NOW - 2 * DAY,
  ...over,
})

/** A connected worker with task 12 in progress for days, not asked. */
const quiet = (forMs: number, over: Partial<SupervisedAgentFacts> = {}): SupervisedAgentFacts => ({
  name: BUILDER,
  role: 'worker',
  connected: true,
  lastActivityAt: NOW - forMs,
  newestClaimAt: NOW - 5 * DAY,
  engagedTaskIds: [12],
  holdsUndone: true,
  ...over,
})
const idle = { engagedTaskIds: [], holdsUndone: false, newestClaimAt: undefined }

describe('the daily list', () => {
  const list = (tasks: SupervisedTaskFacts[], view: Partial<SupervisorView> = {}) =>
    decide({ tasks, ...view }).flatMap((effect) => (effect.kind === 'remind' ? [...effect.taskIds] : []))

  test('has every open task that nothing has happened to for a day, in one message to the sensei', () => {
    const tasks = [
      old(15, { status: 'todo' }),
      old(12),
      old(18, { status: 'waiting' }),
      old(19, { status: 'waiting', owner: undefined }),
      old(20, { lastEventAtMs: NOW - DAY }),
    ]
    expect(decide({ tasks })).toEqual([{ kind: 'remind', to: SENSEI, taskIds: [15, 12, 18, 19, 20] }])
  })

  test('leaves out what is closed, touched since, planned for some day, or waiting for its time', () => {
    const tasks = [
      old(1, { status: 'done' }),
      old(2, { status: 'cancelled' }),
      old(3, { lastEventAtMs: NOW - DAY + 1 }),
      old(4, { status: 'todo', owner: undefined }),
      old(5, { status: 'waiting', waitingUntilMs: NOW + 1 }),
      old(6, { status: 'waiting', waitingUntilMs: NOW - 1 }), // this one has a message of its own
    ]
    expect(list(tasks)).toEqual([])
    expect(list([...tasks, old(7)])).toEqual([7])
  })

  test('comes a day after the last one at the earliest, and never while that is unread', () => {
    expect(list([old(12)], { lastListAtMs: NOW - DAY + 1 })).toEqual([])
    expect(list([old(12)], { lastListAtMs: NOW - DAY })).toEqual([12])
    expect(list([old(12)], { lastListAtMs: NOW - 5 * DAY, listUnread: true })).toEqual([])
  })
})

describe('the time of a waiting task', () => {
  const due = (id: number, waitingUntilMs?: number) =>
    old(id, { status: 'waiting', lastEventAtMs: NOW - HOUR, waitingUntilMs })

  test('is reported to the sensei when it has come, each task on its own', () => {
    expect(decide({ tasks: [due(12, NOW), due(15, NOW + 1), due(18, NOW - 3 * DAY), due(19)] })).toEqual([
      { kind: 'due', to: SENSEI, taskId: 12, waitingUntilMs: NOW },
      { kind: 'due', to: SENSEI, taskId: 18, waitingUntilMs: NOW - 3 * DAY },
    ])
  })

  test('an unread list doesn’t hold it back', () => {
    expect(decide({ tasks: [due(12, NOW)], listUnread: true })).toHaveLength(1)
  })
})

describe('a worker with a task in progress goes quiet', () => {
  const about = (...agents: SupervisedAgentFacts[]) => decide({ agents })
  const question = { kind: 'probe', probeKind: 'stuck', agent: BUILDER, engagedTaskIds: [12] }
  const report = { kind: 'report', to: SENSEI, subject: BUILDER, engagedTaskIds: [12] }

  test('after 30 minutes it is asked, once', () => {
    expect(about(quiet(30 * MINUTE - 1))).toEqual([])
    expect(about(quiet(30 * MINUTE))).toEqual([{ ...question, quietMs: 30 * MINUTE }] as never)
    expect(about(quiet(31 * MINUTE, { lastAskedAt: NOW - MINUTE }))).toEqual([])
  })

  test('5 minutes after the question the sensei is told, however long it had been quiet before', () => {
    for (const ms of [35 * MINUTE, 8 * HOUR]) {
      expect(about(quiet(ms, { lastAskedAt: NOW - 5 * MINUTE + 1 }))).toEqual([])
      expect(about(quiet(ms, { lastAskedAt: NOW - 5 * MINUTE }))).toEqual([
        { ...report, status: 'up-but-stuck', quietMs: ms },
      ] as never)
    }
    expect(about(quiet(8 * HOUR))).toEqual([{ ...question, quietMs: 8 * HOUR }] as never)
  })

  test('a question from before its last call doesn’t count', () => {
    const lastAskedAt = NOW - 2 * HOUR
    expect(about(quiet(29 * MINUTE, { lastAskedAt }))).toEqual([])
    expect(about(quiet(40 * MINUTE, { lastAskedAt }))).toEqual([{ ...question, quietMs: 40 * MINUTE }] as never)
  })

  test('without a session it can’t be asked, and the sensei is told after 35 minutes', () => {
    const gone = { connected: false }
    const told = (quietMs: number) => [{ ...report, status: 'down', quietMs }] as never
    expect(about(quiet(35 * MINUTE - 1, gone))).toEqual([])
    expect(about(quiet(35 * MINUTE, gone))).toEqual(told(35 * MINUTE))
    // It was asked, and then its session ended.
    expect(about(quiet(33 * MINUTE, { ...gone, lastAskedAt: NOW - 5 * MINUTE }))).toEqual(told(33 * MINUTE))
  })

  test('the clock starts when its newest task came to it, if that is later than its last call', () => {
    const got = (ms: number, over: Partial<SupervisedAgentFacts> = {}) =>
      about(quiet(2 * HOUR, { newestClaimAt: NOW - ms, ...over }))
    expect(got(MINUTE)).toEqual([])
    expect(got(30 * MINUTE)).toEqual([{ ...question, quietMs: 30 * MINUTE }] as never)
    // What it was asked while it had nothing to do was about something else.
    expect(got(20 * MINUTE, { lastAskedAt: NOW - HOUR })).toEqual([])
    const never = { connected: false, lastActivityAt: undefined }
    expect(got(HOUR, never)).toEqual([{ ...report, status: 'down', quietMs: HOUR }] as never)
    expect(got(HOUR, { ...never, newestClaimAt: undefined })).toEqual([])
  })

  test('the clock runs only for tasks in progress', () => {
    const without = { engagedTaskIds: [], newestClaimAt: undefined }
    for (const connected of [true, false]) expect(about(quiet(3 * DAY, { ...without, connected }))).toEqual([])
  })

  test('while a report is open there is no second one, and no question', () => {
    for (const status of ['up-but-stuck', 'down'] as const) {
      for (const connected of [true, false]) {
        const openReport = { status, calledSince: false }
        for (const lastAskedAt of [undefined, NOW - HOUR]) {
          expect(about(quiet(3 * DAY, { connected, openReport, lastAskedAt })), status).toEqual([])
          expect(about(quiet(3 * DAY, { connected, openReport, lastAskedAt, ...idle })), `${status}, idle`).toEqual([])
        }
      }
    }
  })

  test('its next call ends the report, also when it has no task any more', () => {
    const back = { kind: 'report', to: SENSEI, subject: BUILDER, status: 'recovered' }
    const openReport = { status: 'up-but-stuck', calledSince: true } as const
    expect(about(quiet(MINUTE, { openReport }))).toEqual([back] as never)
    expect(about(quiet(MINUTE, { openReport, ...idle }))).toEqual([back] as never)
  })

  test('after `down` the message that it connected says it, so there is no other', () => {
    expect(about(quiet(MINUTE, { openReport: { status: 'down', calledSince: true } }))).toEqual([])
  })

  test('each agent has a clock of its own, and whoever isn’t a worker has none', () => {
    const others = (['user', 'peer', 'librarian', 'sensei'] as AgentRole[]).map((role) =>
      quiet(3 * DAY, { name: `the ${role}`, role }),
    )
    const effects = about(quiet(MINUTE), quiet(HOUR, { name: ARCHITECT, engagedTaskIds: [15, 18] }), ...others)
    expect(effects).toEqual([{ ...question, agent: ARCHITECT, quietMs: HOUR, engagedTaskIds: [15, 18] }] as never)
  })
})

describe('the sensei with a task of its own in progress', () => {
  const sensei = (ms: number, over: Partial<SupervisedAgentFacts> = {}) =>
    decide({ agents: [quiet(ms, { name: SENSEI, role: 'sensei', ...over })] })

  test('is asked after 10 minutes, once, and nobody is ever told', () => {
    const question = { kind: 'probe', probeKind: 'stuck', agent: SENSEI, engagedTaskIds: [12] }
    expect(sensei(10 * MINUTE - 1)).toEqual([])
    expect(sensei(10 * MINUTE)).toEqual([{ ...question, quietMs: 10 * MINUTE }] as never)
    expect(sensei(3 * DAY)).toEqual([{ ...question, quietMs: 3 * DAY }] as never)
    expect(sensei(3 * DAY, { lastAskedAt: NOW - 2 * DAY })).toEqual([])
    expect(sensei(3 * DAY, { connected: false })).toEqual([])
  })

  test('not about a task that a worker handed back a moment ago', () => {
    expect(sensei(3 * HOUR, { newestClaimAt: NOW - MINUTE })).toEqual([])
  })

  test('and never when it has nothing in progress', () => {
    expect(sensei(3 * DAY, idle)).toEqual([])
  })

  test('it is the seat that counts, not the role', () => {
    expect(sensei(HOUR, { role: 'worker' })).toEqual(sensei(HOUR))
  })
})

describe('an idle worker', () => {
  const ping = (over: Partial<SupervisedAgentFacts> = {}, ms = DAY) =>
    decide({ agents: [quiet(ms, { ...idle, ...over })] })

  test('is pinged after a day, once, and never reported', () => {
    expect(ping({}, DAY - 1)).toEqual([])
    for (const ms of [DAY, 9 * DAY]) {
      expect(ping({}, ms)).toEqual([{ kind: 'probe', probeKind: 'idle', agent: BUILDER, quietMs: ms }])
    }
    expect(ping({ lastAskedAt: NOW - 8 * DAY }, 9 * DAY)).toEqual([])
  })

  test('not if it owns a waiting task or isn’t connected', () => {
    for (const over of [{ holdsUndone: true }, { connected: false }]) {
      expect(ping(over), Object.keys(over)[0]).toEqual([])
    }
  })
})

test('with nobody in the sensei’s seat nobody is told anything, but a worker is still asked', () => {
  const nobody = { orchestrator: undefined }
  const tasks = [old(12), old(15, { status: 'waiting', waitingUntilMs: NOW - 1 })]
  const returned = quiet(MINUTE, { openReport: { status: 'up-but-stuck', calledSince: true } })
  const silent = [quiet(HOUR, { lastAskedAt: NOW - 10 * MINUTE }), quiet(HOUR, { connected: false })]
  expect(decide({ ...nobody, tasks, agents: [...silent, returned] })).toEqual([])
  expect(decide({ ...nobody, agents: [quiet(HOUR)] })).toHaveLength(1)
})

describe('what the log says', () => {
  function written() {
    const clock = createClock(NOW)
    const log = createLog(clock)
    let state = supervisor.initial()
    const fold = (event: Parameters<typeof supervisor.fold>[1]) => {
      state = supervisor.fold(state, event)
      clock.advance(MINUTE)
      return event
    }
    return {
      log,
      fold,
      state: () => state,
      report: (status: WorkerStatusData['status'], agent = BUILDER) =>
        fold(log.append('worker-status', `agent-${agent}`, { agent, status, queued: true })),
      connect: (agent = BUILDER) =>
        fold(log.append('register', `agent-${agent}`, { agent, role: 'worker', idle: true, queued: true })),
      open: (agent = BUILDER) => supervisor.openReportOf(state, agent)?.status,
    }
  }

  test('the last list, and an old reminder about a single task is none', () => {
    const w = written()
    const last = () => supervisor.lastListOf(w.state())
    w.fold(w.log.appendOld('task-reminder', 'task-012', { to: SENSEI, queued: true }))
    expect(last()).toBeUndefined()
    w.fold(w.log.append('task-reminder', 'system', { to: SENSEI, taskIds: [12], queued: true }))
    const second = w.fold(w.log.append('task-reminder', 'system', { to: SENSEI, taskIds: [15], queued: true }))
    expect(last()).toEqual({ eventId: second.id, atMs: Date.parse(second.ts) })
  })

  test('when each agent was last asked, whatever the question', () => {
    const w = written()
    const asked = () => [BUILDER, ARCHITECT].map((agent) => supervisor.lastAskedOf(w.state(), agent))
    expect(asked()).toEqual([undefined, undefined])
    const ask = (agent: string, probeKind: 'stuck' | 'idle') =>
      Date.parse(w.fold(w.log.append('agent-probe', `agent-${agent}`, { agent, quietMinutes: 30, probeKind })).ts)
    ask(BUILDER, 'stuck')
    const other = ask(ARCHITECT, 'stuck')
    const ping = ask(BUILDER, 'idle')
    w.connect()
    expect(asked()).toEqual([ping, other])
  })

  test('a report is open until the agent is back or connects again', () => {
    const w = written()
    expect(w.open()).toBeUndefined()
    const stuck = w.report('up-but-stuck')
    expect(supervisor.openReportOf(w.state(), BUILDER)).toEqual({
      status: 'up-but-stuck',
      atMs: Date.parse(stuck.ts),
    })
    w.report('recovered')
    expect(w.open()).toBeUndefined()
    for (const status of ['down', 'up-but-stuck'] as const) {
      w.report(status)
      expect(w.open()).toBe(status)
      w.connect()
      expect(w.open()).toBeUndefined()
    }
  })

  test('nothing else closes it, and another agent’s events least of all', () => {
    const w = written()
    w.report('up-but-stuck')
    w.report('down', ARCHITECT)
    w.report('recovered', ARCHITECT)
    w.connect(ARCHITECT)
    w.fold(w.log.append('disconnect', 'agent-builder', { agent: BUILDER }))
    w.fold(w.log.append('send', 'agent-builder', { agent: SENSEI, from: BUILDER, text: 'x', queued: true }))
    w.fold(w.log.append('agent-probe', 'agent-builder', { agent: BUILDER, quietMinutes: 30, probeKind: 'stuck' }))
    w.fold(w.log.appendRaw('worker-status', 'agent-builder', null))
    expect([w.open(), w.open(ARCHITECT)]).toEqual(['up-but-stuck', undefined])
  })
})
