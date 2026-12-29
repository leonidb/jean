/** Tasks conformance: the executable form of `tasks.ts`. All events are made up. */

import { describe, expect, test } from 'bun:test'
import { counted, createClock, createLog } from '../fixture/index.ts'
import { tasks } from '../tasks/index.ts'
import type { AssignCommand, HandBackCommand, Roles, StatusCommand, TaskEvent, UpdateCommand } from './tasks.ts'
import { type AgentName, type StoredEvent, type TaskStatus, taskStream } from './vocabulary.ts'

const SENSEI = 'sensei'
const BUILDER = 'builder'
const ARCHITECT = 'architect'
const TESTER = 'tester'
const HUMAN = 'human'

const STATUSES: readonly TaskStatus[] = ['todo', 'in-progress', 'waiting', 'done', 'cancelled']
const MINUTE = 60_000

const roles: Roles = { orchestrator: SENSEI, isWorker: (name) => [BUILDER, ARCHITECT, TESTER].includes(name) }
const playbookExists = (id: string) => id === 'build'

type Decision = { ok: true; events: readonly TaskEvent[] } | { ok: false; refusal: unknown }

/** One dojo's tasks: a decision's events are written and folded, like the server
 *  does it. `roster` is who has connected. */
function board(
  roster: AgentName[] = [SENSEI, BUILDER, ARCHITECT, TESTER],
  orchestrator: AgentName | undefined = SENSEI,
) {
  const clock = createClock()
  const log = createLog(clock)
  let state = tasks.initial()

  const fold = (event: StoredEvent): StoredEvent => {
    state = tasks.fold(state, event, (name) => roster.includes(name), orchestrator)
    return event
  }
  const write = (id: number, decision: Decision): readonly StoredEvent[] => {
    if (!decision.ok) throw new Error(`refused: ${JSON.stringify(decision.refusal)}`)
    return decision.events.map((e) => fold(log.append(e.type, taskStream(id), e.data)))
  }
  const status = (cmd: Omit<StatusCommand, 'taskId' | 'actor'>, id = 1) =>
    write(id, tasks.decideStatus(state, { taskId: id, actor: SENSEI, ...cmd }))
  const assign = (owner: AgentName | null, id = 1) =>
    write(id, tasks.decideAssign(state, { taskId: id, owner, actor: SENSEI }, roles))

  return {
    clock,
    roster,
    fold,
    log,
    status,
    assign,
    state: () => state,
    task: (id = 1) => {
      const task = tasks.taskOf(state, id)
      if (!task) throw new Error(`there is no task ${id}`)
      return task
    },
    subscribers: (id = 1) => [...tasks.subscribersOf(state, id)].sort(),
    create: (title = 'Faster login page') => {
      const id = tasks.nextTaskId(state)
      write(id, tasks.decideCreate({ title, description: '', actor: SENSEI }, roles, playbookExists))
      return id
    },
    handBack: (actor: AgentName, id = 1) =>
      write(id, tasks.decideHandBack(state, { taskId: id, note: 'finished', actor }, roles)),
    subscribe: (agent: AgentName, id = 1) =>
      fold(log.append('task-subscribed', taskStream(id), { agent, actor: SENSEI, queued: true })),
  }
}

/** Task 1, owned by the builder, in this status. */
function taskIn(status: TaskStatus) {
  const b = board()
  b.create()
  b.assign(BUILDER)
  if (status !== 'todo') b.status({ from: 'todo', to: status, ...(status === 'waiting' && { waitingFor: 'human' }) })
  return b
}

const kinds = (events: readonly { type: string }[]) => events.map((e) => e.type)
const refusal = (decision: { ok: boolean; refusal?: unknown }) => (decision.ok ? 'not refused' : decision.refusal)

describe('the status', () => {
  test('an open task can go to any other status, a closed one can only be opened again', () => {
    const next: Record<TaskStatus, TaskStatus[]> = {
      todo: ['in-progress', 'waiting', 'done', 'cancelled'],
      'in-progress': ['todo', 'waiting', 'done', 'cancelled'],
      // Again to waiting: that changes whom it waits for.
      waiting: ['todo', 'in-progress', 'waiting', 'done', 'cancelled'],
      done: ['todo', 'in-progress'],
      cancelled: ['todo', 'in-progress'],
    }
    for (const from of STATUSES) {
      expect(
        STATUSES.filter((to) => tasks.canTransition(from, to)),
        `from ${from}`,
      ).toEqual(next[from])
    }
  })

  test('a change is one event, and the task has the new status since then', () => {
    const b = taskIn('todo')
    b.clock.advance(MINUTE)
    const [event, ...more] = b.status({ from: 'todo', to: 'in-progress' })
    expect(more).toEqual([])
    expect(event?.type).toBe('task-status')
    expect(event?.data).toEqual({ from: 'todo', to: 'in-progress', actor: SENSEI })
    expect(b.task()).toMatchObject({ status: 'in-progress', statusSince: event?.ts, owner: BUILDER })
  })

  test('each reason to refuse a change comes before the ones after it', () => {
    const b = board()
    b.create()
    const { statusSince } = b.task()
    const decide = (cmd: Partial<StatusCommand>) =>
      refusal(tasks.decideStatus(b.state(), { taskId: 1, from: 'todo', to: 'todo', actor: SENSEI, ...cmd }))

    expect(decide({ taskId: 9, actorRole: 'worker' })).toEqual({ kind: 'unknown-task' })
    expect(decide({ actorRole: 'worker', from: 'done' })).toEqual({ kind: 'worker-forbidden', act: 'status' })
    expect(decide({ from: 'done', to: 'waiting' })).toEqual({
      kind: 'not-in-that-status',
      from: 'done',
      status: 'todo',
      statusSince,
      owner: undefined,
    })
    expect(decide({})).toEqual({ kind: 'same-status', status: 'todo' })
    expect(decide({ to: 'waiting' })).toEqual({ kind: 'waiting-for-required' })
    expect(decide({ to: 'in-progress' })).toEqual({ kind: 'owner-required' })

    b.status({ from: 'todo', to: 'done' })
    expect(decide({ from: 'done', to: 'done' })).toEqual({ kind: 'same-status', status: 'done' })
    expect(decide({ from: 'done', to: 'waiting' })).toEqual({ kind: 'only-reopen', from: 'done', to: 'waiting' })
  })
})

describe('waiting', () => {
  const monday = '2026-03-09T08:00:00.000Z'
  const past = '2020-01-01T00:00:00.000Z'

  const park = (b: ReturnType<typeof board>) => {
    const { waitingFor, waitingNote, waitingUntil, waitingUntilReported } = b.task()
    return { waitingFor, waitingNote, waitingUntil, waitingUntilReported }
  }
  const nothing = {
    waitingFor: undefined,
    waitingNote: undefined,
    waitingUntil: undefined,
    waitingUntilReported: undefined,
  }

  test('parking again replaces everything the last park said, and not since when the task waits', () => {
    const b = taskIn('in-progress')
    b.status({
      from: 'in-progress',
      to: 'waiting',
      waitingFor: 'external',
      waitingNote: 'the review',
      waitingUntil: monday,
    })
    expect(park(b)).toEqual({
      ...nothing,
      waitingFor: 'external',
      waitingNote: 'the review',
      waitingUntil: monday,
    })
    const { statusSince } = b.task()

    b.clock.advance(MINUTE)
    b.status({ from: 'waiting', to: 'waiting', waitingFor: 'human' })
    expect(park(b)).toEqual({ ...nothing, waitingFor: 'human' })
    expect(b.task().statusSince).toBe(statusSince)
  })

  test('a task that no longer waits says nothing about waiting', () => {
    for (const to of STATUSES.filter((s) => s !== 'waiting')) {
      const b = taskIn('in-progress')
      b.status({ from: 'in-progress', to: 'waiting', waitingFor: 'human', waitingNote: 'why', waitingUntil: monday })
      b.status({ from: 'waiting', to })
      expect(park(b), to).toEqual(nothing)
    }
  })

  test('its time is reported once, and a new park starts without a report', () => {
    const b = taskIn('in-progress')
    // One in the past is accepted.
    b.status({ from: 'in-progress', to: 'waiting', waitingFor: 'external', waitingUntil: past })
    const before = b.task()

    b.fold(b.log.append('task-due', 'task-1', { waitingUntil: monday }))
    expect(b.task().waitingUntilReported, 'the report of another time').toBeUndefined()

    const due = b.fold(b.log.append('task-due', 'task-1', { waitingUntil: past }))
    expect(b.task(), 'nothing else changes').toEqual({ ...before, waitingUntilReported: true, lastEventAt: due.ts })

    b.status({ from: 'waiting', to: 'waiting', waitingFor: 'external', waitingUntil: past })
    expect(b.task().waitingUntilReported).toBeUndefined()
  })
})

describe('the owner', () => {
  test('assigning sets the owner and leaves the status, whatever it is', () => {
    for (const status of STATUSES) {
      const b = taskIn(status)
      const before = b.task()
      const events = b.assign(ARCHITECT)
      expect(kinds(events), status).toEqual(['task-subscribed', 'task-handed'])
      expect(events.map((e) => e.data)).toEqual([
        { agent: ARCHITECT, actor: 'infra' },
        { agent: ARCHITECT, previousAgent: BUILDER, actor: SENSEI },
      ])
      expect(b.task()).toEqual({
        ...before,
        owner: ARCHITECT,
        previousOwners: [BUILDER],
        lastEventAt: events[1]?.ts as string,
      })
    }
  })

  test('one that is subscribed isn’t subscribed again, and assigning to the same one writes nothing', () => {
    const b = taskIn('todo')
    expect(kinds(b.assign(SENSEI))).toEqual(['task-handed'])
    expect(kinds(b.assign(BUILDER))).toEqual(['task-handed'])
    expect(b.assign(BUILDER)).toEqual([])
  })

  test('only a task in todo can lose its owner again', () => {
    const b = taskIn('todo')
    const [event] = b.assign(null)
    expect(event?.data).toEqual({ previousAgent: BUILDER, actor: SENSEI })
    expect(b.task().owner).toBeUndefined()
    expect(b.assign(null), 'it has none already').toEqual([])

    for (const status of STATUSES.filter((s) => s !== 'todo')) {
      const decision = tasks.decideAssign(taskIn(status).state(), { taskId: 1, owner: null, actor: SENSEI }, roles)
      expect(refusal(decision)).toEqual({ kind: 'not-in-todo', status })
    }
  })

  test('everyone else who has owned it is remembered once, in the order they first got it', () => {
    const b = taskIn('todo')
    for (const next of [ARCHITECT, BUILDER, TESTER, ARCHITECT, SENSEI]) b.assign(next)
    expect(b.task()).toMatchObject({ owner: SENSEI, previousOwners: [BUILDER, ARCHITECT, TESTER] })
    b.assign(ARCHITECT)
    expect(b.task().previousOwners).toEqual([BUILDER, TESTER, SENSEI])
  })

  test('what is refused', () => {
    const b = taskIn('todo')
    const decide = (cmd: Partial<AssignCommand>) =>
      refusal(tasks.decideAssign(b.state(), { taskId: 1, owner: ARCHITECT, actor: SENSEI, ...cmd }, roles))
    expect(decide({ taskId: 9 })).toEqual({ kind: 'unknown-task' })
    expect(decide({ actor: ARCHITECT, actorRole: 'worker' })).toEqual({ kind: 'worker-forbidden', act: 'assign' })
    expect(decide({ owner: HUMAN })).toEqual({ kind: 'not-an-agent', name: HUMAN })
  })
})

describe('handing back', () => {
  test('makes the sensei the owner, with the note, and leaves the status and the subscription', () => {
    for (const status of STATUSES) {
      const b = taskIn(status)
      const events = b.handBack(BUILDER)
      expect(kinds(events), status).toEqual(['task-handed'])
      expect(events[0]?.data).toEqual({
        agent: SENSEI,
        previousAgent: BUILDER,
        note: 'finished',
        actor: BUILDER,
      })
      expect(b.task()).toMatchObject({ status, owner: SENSEI, previousOwners: [BUILDER] })
      expect(b.subscribers()).toEqual([BUILDER, SENSEI])
    }
  })

  test('a sensei that took the seat later is subscribed first', () => {
    const b = taskIn('in-progress')
    const successor: Roles = { ...roles, orchestrator: 'sensei-two' }
    const cmd: HandBackCommand = { taskId: 1, note: 'finished', actor: BUILDER }
    const decision = tasks.decideHandBack(b.state(), cmd, successor)
    expect(decision.ok && decision.events).toMatchObject([
      { type: 'task-subscribed', data: { agent: 'sensei-two', actor: 'infra' } },
      { type: 'task-handed', data: { agent: 'sensei-two', previousAgent: BUILDER } },
    ])
  })

  test('only the worker that owns the task can do it', () => {
    const b = taskIn('todo')
    const decide = (cmd: Partial<HandBackCommand>, who = roles) =>
      refusal(tasks.decideHandBack(b.state(), { taskId: 1, note: 'finished', actor: BUILDER, ...cmd }, who))
    expect(decide({ taskId: 9 })).toEqual({ kind: 'unknown-task' })
    expect(decide({ actor: ARCHITECT })).toEqual({ kind: 'not-the-owner', owner: BUILDER })
    expect(decide({}, { ...roles, orchestrator: undefined })).toEqual({ kind: 'no-orchestrator' })

    b.assign(SENSEI)
    expect(decide({ actor: SENSEI }), 'the sensei has nobody to hand it to').toEqual({
      kind: 'not-the-owner',
      owner: SENSEI,
    })
    b.assign(null)
    expect(decide({})).toEqual({ kind: 'not-the-owner', owner: undefined })
  })
})

describe('creating and correcting', () => {
  test('a new task is in todo and nobody’s, and the sensei hears about it from the first event', () => {
    const b = board()
    const decision = tasks.decideCreate(
      { title: 'Faster login page', description: 'Under a second.', playbook: 'build', actor: SENSEI },
      roles,
      playbookExists,
    )
    expect(decision.ok && decision.events).toEqual([
      { type: 'task-subscribed', data: { agent: SENSEI, actor: 'infra' } },
      {
        type: 'task-created',
        data: { title: 'Faster login page', description: 'Under a second.', playbook: 'build', actor: SENSEI },
      },
    ])
    b.create()
    const { createdAt } = b.task()
    expect(b.task()).toEqual({
      id: 1,
      title: 'Faster login page',
      description: '',
      status: 'todo',
      previousOwners: [],
      createdAt,
      statusSince: createdAt,
      lastEventAt: createdAt,
    })
    expect(b.create()).toBe(2)
    expect(tasks.all(b.state()).map((t) => t.id)).toEqual([1, 2])
  })

  test('without a sensei on record there is nobody to subscribe', () => {
    const decision = tasks.decideCreate(
      { title: 't', description: '' },
      { ...roles, orchestrator: undefined },
      () => true,
    )
    expect(decision.ok && kinds(decision.events)).toEqual(['task-created'])
  })

  test('a correction writes only what really changes', () => {
    const b = board()
    b.create()
    const update = (cmd: Partial<UpdateCommand>) => {
      const decision = tasks.decideUpdate(b.state(), { taskId: 1, actor: SENSEI, ...cmd }, playbookExists)
      if (!decision.ok) return decision.refusal
      for (const e of decision.events) b.fold(b.log.append(e.type, 'task-1', e.data))
      return decision.events.map((e) => e.data)
    }
    expect(update({ title: 'Faster login page', description: 'Under a second.', playbook: 'build' })).toEqual([
      { description: 'Under a second.', playbook: 'build', actor: SENSEI },
    ])
    expect(b.task()).toMatchObject({ description: 'Under a second.', playbook: 'build' })
    expect(update({ description: 'Under a second.' })).toEqual([])
    // What a correction doesn't name stays.
    expect(update({ title: 'Fast login page' })).toEqual([{ title: 'Fast login page', actor: SENSEI }])
    expect(b.task()).toMatchObject({ title: 'Fast login page', description: 'Under a second.', playbook: 'build' })
    expect(update({ playbook: null })).toEqual([{ playbook: null, actor: SENSEI }])
    expect(b.task().playbook).toBeUndefined()
    expect(update({ playbook: null }), 'it has none already').toEqual([])

    expect(update({ taskId: 9, title: 'x' })).toEqual({ kind: 'unknown-task' })
    expect(update({ playbook: 'bild' })).toEqual({ kind: 'unknown-playbook', playbook: 'bild' })
    expect(update({ actorRole: 'worker', title: 'x' })).toEqual({ kind: 'worker-forbidden', act: 'update' })
  })

  test('a worker creates nothing, and a playbook has to exist', () => {
    const create = (playbook: string | undefined, role?: 'worker') =>
      refusal(tasks.decideCreate({ title: 't', description: '', playbook }, roles, playbookExists, role))
    expect(create(undefined, 'worker')).toEqual({ kind: 'worker-forbidden', act: 'create' })
    expect(create('bild')).toEqual({ kind: 'unknown-playbook', playbook: 'bild' })
  })
})

describe('whose role counts', () => {
  test('the registered one, and a claimed one only if it is `worker`', () => {
    expect(tasks.resolveActorRole('sensei', 'worker')).toBe('worker')
    expect(tasks.resolveActorRole('worker', 'sensei')).toBe('sensei')
    expect(tasks.resolveActorRole('worker', undefined)).toBe('worker')
    expect(tasks.resolveActorRole('sensei', undefined)).toBeUndefined()
    expect(tasks.resolveActorRole(undefined, undefined)).toBeUndefined()
  })
})

describe('who is subscribed', () => {
  const roster = (name: AgentName) => [SENSEI, BUILDER, ARCHITECT].includes(name)

  test('the sensei and everyone who got the task, and nobody leaves by themselves', () => {
    const b = taskIn('in-progress')
    b.assign(ARCHITECT)
    b.handBack(ARCHITECT)
    b.status({ from: 'in-progress', to: 'done' })
    // Commenting doesn't subscribe.
    b.fold(b.log.append('task-comment', 'task-1', { agent: TESTER, role: 'worker', text: 'I saw this too' }))
    expect(b.subscribers()).toEqual([ARCHITECT, BUILDER, SENSEI])
  })

  test('the sensei subscribes another agent, which is told', () => {
    const b = taskIn('todo')
    const decide = (cmd: { taskId?: number; agent: AgentName; actorRole?: 'worker' }) =>
      tasks.decideSubscribe(b.state(), { taskId: 1, actor: SENSEI, ...cmd }, roster)
    expect(decide({ agent: ARCHITECT })).toEqual({
      ok: true,
      data: { agent: ARCHITECT, actor: SENSEI, queued: true },
    })
    expect(refusal(decide({ agent: ARCHITECT, taskId: 9 }))).toEqual({ kind: 'unknown-task' })
    expect(refusal(decide({ agent: ARCHITECT, actorRole: 'worker' }))).toEqual({
      kind: 'worker-forbidden',
      act: 'subscribe',
    })
    expect(refusal(decide({ agent: HUMAN }))).toEqual({ kind: 'not-a-mailbox-holder', name: HUMAN })
    expect(refusal(decide({ agent: BUILDER }))).toEqual({ kind: 'already-subscribed' })
  })

  test('and unsubscribes anyone but the owner', () => {
    const b = taskIn('todo')
    b.assign(ARCHITECT)
    const decide = (cmd: { taskId?: number; agent: AgentName; actorRole?: 'worker' }) =>
      tasks.decideUnsubscribe(b.state(), { taskId: 1, actor: SENSEI, ...cmd })
    expect(refusal(decide({ agent: BUILDER, taskId: 9 }))).toEqual({ kind: 'unknown-task' })
    expect(refusal(decide({ agent: BUILDER, actorRole: 'worker' }))).toEqual({
      kind: 'worker-forbidden',
      act: 'unsubscribe',
    })
    expect(refusal(decide({ agent: ARCHITECT }))).toEqual({ kind: 'is-the-owner', owner: ARCHITECT })
    expect(refusal(decide({ agent: TESTER }))).toEqual({ kind: 'not-subscribed' })

    const decision = decide({ agent: BUILDER })
    expect(decision).toEqual({ ok: true, data: { agent: BUILDER, actor: SENSEI } })
    if (decision.ok) b.fold(b.log.append('task-unsubscribed', 'task-1', decision.data))
    expect(b.subscribers()).toEqual([ARCHITECT, SENSEI])
  })

  test('a subscription can come before its task: it makes none, and counts once there is one', () => {
    const b = board()
    b.subscribe(SENSEI)
    expect(tasks.taskOf(b.state(), 1)).toBeUndefined()
    expect(b.subscribers()).toEqual([])
    expect(tasks.nextTaskId(b.state())).toBe(1)
    b.fold(b.log.append('task-created', 'task-1', { title: 't', description: '' }))
    expect(b.subscribers()).toEqual([SENSEI])
  })

  test('the log can’t subscribe someone who has no mailbox, and one without an actor counts', () => {
    const b = board([SENSEI, BUILDER])
    b.create()
    const raw = (data: unknown) => b.fold(b.log.appendRaw('task-subscribed', 'task-1', data))
    raw({ agent: HUMAN, actor: 'infra' })
    raw({ agent: 42, actor: 'infra' })
    raw(null)
    expect(b.subscribers()).toEqual([SENSEI])
    raw({ agent: BUILDER })
    raw({ agent: BUILDER })
    expect(b.subscribers()).toEqual([BUILDER, SENSEI])
  })
})

describe('what the other modules ask', () => {
  test('how the task stood right after an event, whenever it is asked', () => {
    const b = taskIn('todo')
    const moment = (event: StoredEvent | undefined) => tasks.momentOf(b.state(), event?.id ?? -1)
    const [started] = b.status({ from: 'todo', to: 'in-progress' })
    const [parked] = b.status({
      from: 'in-progress',
      to: 'waiting',
      waitingFor: 'external',
      waitingUntil: '2026-03-09T08:00:00.000Z',
    })
    const due = b.fold(b.log.append('task-due', 'task-1', { waitingUntil: '2026-03-09T08:00:00.000Z' }))
    const [, handed] = b.assign(ARCHITECT)
    const comment = b.fold(b.log.append('task-comment', 'task-1', { agent: SENSEI, role: 'sensei', text: 'go on' }))
    b.status({ from: 'waiting', to: 'done' })

    expect(moment(started)).toEqual({ status: 'in-progress', owner: BUILDER })
    expect(moment(parked)).toEqual({ status: 'waiting', owner: BUILDER, waitingFor: 'external' })
    expect(moment(due)).toEqual({ status: 'waiting', owner: BUILDER, waitingFor: 'external' })
    expect(moment(handed)).toEqual({ status: 'waiting', owner: ARCHITECT, waitingFor: 'external' })
    expect(moment(comment)).toBeUndefined()
  })

  test('when something last happened to the task: its own events count, and nothing that only names it', () => {
    const b = taskIn('waiting')
    const at = '2026-03-09T08:00:00.000Z'
    const added = (kind: string, stream: string, data: unknown) => {
      b.clock.advance(MINUTE)
      return b.fold(b.log.appendRaw(kind, stream, data)).ts === b.task().lastEventAt
    }
    const its: [string, unknown][] = [
      ['task-comment', { agent: BUILDER, role: 'worker', text: 'halfway' }],
      ['task-updated', { title: 'Much faster login page', actor: SENSEI }],
      ['task-handed', { agent: ARCHITECT, previousAgent: BUILDER, actor: SENSEI }],
      ['task-status', { from: 'waiting', to: 'waiting', waitingFor: 'external', waitingUntil: at, actor: SENSEI }],
      ['task-due', { waitingUntil: at }],
    ]
    for (const [kind, data] of its) expect(added(kind, 'task-1', data), kind).toBe(true)
    const others: [string, string, unknown][] = [
      ['send', 'task-1', { agent: BUILDER, from: SENSEI, text: 'how is it going', queued: true }],
      ['task-subscribed', 'task-1', { agent: TESTER, actor: SENSEI, queued: true }],
      ['task-unsubscribed', 'task-1', { agent: TESTER, actor: SENSEI }],
      ['task-reminder', 'system', { to: SENSEI, taskIds: [1], queued: true }],
    ]
    for (const [kind, stream, data] of others) expect(added(kind, stream, data), kind).toBe(false)
  })

  test('what an agent has to do: tasks in progress are named, a waiting one only counts, one in todo doesn’t', () => {
    const b = board()
    const own = (status: TaskStatus) => {
      const id = b.create()
      b.assign(BUILDER, id)
      if (status !== 'todo')
        b.status({ from: 'todo', to: status, ...(status === 'waiting' && { waitingFor: 'human' }) }, id)
      return id
    }
    const load = () => tasks.supervisionLoadOf(b.state(), BUILDER)
    const nothing = { engagedTaskIds: [], holdsUndone: false }

    for (const status of ['todo', 'done', 'cancelled'] as const) own(status)
    expect(load()).toEqual(nothing)
    own('waiting')
    expect(load()).toEqual({ engagedTaskIds: [], holdsUndone: true })
    const first = own('in-progress')
    const second = own('in-progress')
    expect(load()).toMatchObject({ engagedTaskIds: [first, second], holdsUndone: true })

    // A task that somebody else has now is no longer the builder's.
    b.assign(ARCHITECT, first)
    b.handBack(BUILDER, second)
    expect(load().engagedTaskIds).toEqual([])
    expect(tasks.supervisionLoadOf(b.state(), SENSEI).engagedTaskIds).toEqual([second])
    expect(tasks.supervisionLoadOf(b.state(), HUMAN)).toEqual(nothing)
  })

  test('since when an agent has work in progress: the start or the assignment, whichever came later', () => {
    const b = taskIn('in-progress')
    const claim = (agent: AgentName) => tasks.supervisionLoadOf(b.state(), agent).newestStallingClaim
    expect(claim(BUILDER)).toBe(b.task().statusSince)

    b.clock.advance(MINUTE)
    b.fold(b.log.append('task-comment', 'task-1', { agent: SENSEI, role: 'sensei', text: 'any news' }))
    expect(claim(BUILDER), 'a comment doesn’t move it').toBe(b.task().statusSince)
    const [, handed] = b.assign(ARCHITECT)
    expect(claim(ARCHITECT)).toBe(handed?.ts as string)
    b.clock.advance(MINUTE)
    b.fold(b.log.append('task-handed', 'task-1', { agent: ARCHITECT, actor: SENSEI }))
    expect(claim(ARCHITECT), 'nor does giving it to the one that has it').toBe(handed?.ts as string)

    // The newest of several, and one whose time nobody can read is none.
    b.clock.advance(MINUTE)
    b.create()
    b.assign(ARCHITECT, 2)
    const [started] = b.status({ from: 'todo', to: 'in-progress' }, 2)
    expect(claim(ARCHITECT)).toBe(started?.ts as string)
    b.create()
    b.fold({ ...b.log.append('task-handed', 'task-3', { agent: TESTER, actor: SENSEI }), ts: 'no time' })
    b.fold({
      ...b.log.append('task-status', 'task-3', { from: 'todo', to: 'in-progress', actor: SENSEI }),
      ts: 'no time',
    })
    expect(tasks.supervisionLoadOf(b.state(), TESTER)).toEqual({ engagedTaskIds: [3], holdsUndone: true })
  })
})

describe('reading the log', () => {
  test('a status is taken as it is, and of two tasks with one number the first counts', () => {
    const b = board()
    b.create()
    b.fold(b.log.append('task-status', 'task-1', { from: 'todo', to: 'done' }))
    b.fold(b.log.append('task-status', 'task-1', { from: 'done', to: 'waiting', waitingFor: 'human' }))
    b.fold(b.log.append('task-status', 'task-1', { from: 'waiting', to: 'in-progress' }))
    b.fold(b.log.append('task-created', 'task-1', { title: 'another one', description: '' }))
    expect(b.task()).toMatchObject({ status: 'in-progress', title: 'Faster login page' })
    expect(tasks.all(b.state())).toHaveLength(1)
  })

  test('what belongs to no task, or says nothing readable, changes nothing', () => {
    const b = taskIn('in-progress')
    const before = { ...b.task() }
    const strange: [string, string, unknown][] = [
      ['task-status', 'task-9', { from: 'todo', to: 'done' }],
      ['task-handed', 'task-9', { agent: BUILDER }],
      ['task-status', 'task-one', { from: 'todo', to: 'done' }],
      ['task-unsubscribed', 'task-1', { agent: TESTER, actor: SENSEI }],
      ['task-unsubscribed', 'task-1', null],
      ['task-status', 'task-1', { from: 'in-progress', to: 'active' }],
      ['task-handed', 'task-1', { agent: 7, actor: SENSEI }],
      ['task-handed', 'task-1', { agent: null, actor: SENSEI }],
      ['task-archived', 'task-1', { reason: 'from a newer Jean' }],
    ]
    let checked = 0
    for (const [kind, stream, data] of strange) {
      b.fold(b.log.appendRaw(kind, stream, data))
      expect(b.task(), `${kind} on ${stream}`).toEqual(before)
      checked++
    }
    counted('strange events', checked, strange.length)
    expect(tasks.all(b.state())).toHaveLength(1)
    expect(b.subscribers()).toEqual([BUILDER, SENSEI])
  })
})

describe('format 1', () => {
  const created = (queue: string) => ({ title: 'Faster login page', description: '', queue, actor: SENSEI })

  test('an agent in the queue is the owner, and it and the sensei are subscribed', () => {
    const b = board()
    b.fold(b.log.appendOld('task-created', 'task-001', created(BUILDER)))
    expect(b.task()).toMatchObject({ status: 'todo', owner: BUILDER })
    expect(b.subscribers()).toEqual([BUILDER, SENSEI])

    b.fold(b.log.appendOld('task-updated', 'task-001', { agent: ARCHITECT, actor: SENSEI }))
    expect(b.task()).toMatchObject({ owner: ARCHITECT, previousOwners: [BUILDER] })
    expect(b.subscribers()).toEqual([ARCHITECT, BUILDER, SENSEI])
  })

  test('any other word in the queue is nobody, also when an agent of that name connects later', () => {
    const b = board([SENSEI])
    b.fold(b.log.appendOld('task-created', 'task-001', created(BUILDER)))
    b.roster.push(BUILDER)
    b.fold(b.log.appendOld('task-status', 'task-001', { from: 'todo', to: 'in-progress', actor: SENSEI }))
    expect(b.task()).toMatchObject({ status: 'in-progress', previousOwners: [] })
    expect(b.task().owner).toBeUndefined()
    expect(b.subscribers()).toEqual([SENSEI])
  })

  test('with nobody in the sensei’s seat only the agent is subscribed', () => {
    const b = board([BUILDER], undefined)
    b.fold(b.log.appendOld('task-created', 'task-001', created(BUILDER)))
    expect(b.subscribers()).toEqual([BUILDER])
  })

  test('its rules go by the number of the event, not by what it looks like', () => {
    const b = board()
    b.fold(b.log.append('task-created', 'task-1', created(BUILDER)))
    b.fold(b.log.append('task-handed', 'task-1', { agent: ARCHITECT, actor: SENSEI }))
    expect(b.task()).toMatchObject({ owner: ARCHITECT, previousOwners: [] })
    expect(b.subscribers()).toEqual([])
  })

  test('`assigned` is todo, and a playbook of null is none', () => {
    const b = board()
    b.fold(b.log.appendOld('task-created', 'task-001', { ...created(BUILDER), playbook: null }))
    const event = b.fold(b.log.appendOld('task-status', 'task-001', { from: 'todo', to: 'assigned', actor: SENSEI }))
    expect(b.task()).toMatchObject({ status: 'todo', owner: BUILDER })
    expect(b.task().playbook).toBeUndefined()
    expect(tasks.momentOf(b.state(), event.id)).toEqual({ status: 'todo', owner: BUILDER })
  })
})
