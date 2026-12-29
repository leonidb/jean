/** What shows only when the modules work together, and over a long time. */

import { describe, expect, test } from 'bun:test'
import type { AckData } from '../contracts/vocabulary.ts'
import { counted, createRng } from '../fixture/index.ts'
import { createDojo, DAY, HOUR, MINUTE } from './dojo.ts'

const opened = () => {
  const dojo = createDojo()
  dojo.open()
  return dojo
}

describe('an agent that connects', () => {
  test('is told at once of what came while it was away', () => {
    const dojo = opened()
    dojo.read('builder')
    dojo.disconnect('builder')
    dojo.do('sensei', 'send', { to: 'builder', text: 'Update when you can.' })
    dojo.pass(3 * MINUTE)
    expect(dojo.announcements('builder')).toEqual([])
    dojo.connect('builder')
    expect(dojo.announcements('builder')).toMatchObject([{ at: dojo.now() }])
    expect(dojo.read('builder')).toMatchObject([{ quote: 'Update when you can.' }])
  })

  test('starts with nothing of the session before it, neither its last call nor what it was told', () => {
    const dojo = opened()
    dojo.do('sensei', 'send', { to: 'builder', text: 'Update when you can.' })
    dojo.call('builder', 'inbox', {})
    dojo.disconnect('builder')
    dojo.connect('builder')
    expect(dojo.announcements('builder').at(-1)).toMatchObject({ at: dojo.now() })
  })

  test('the sensei hears of others that come and go', () => {
    const dojo = opened()
    dojo.read('sensei')
    dojo.disconnect('builder')
    dojo.disconnect('builder')
    dojo.connect('builder')
    expect(dojo.waitingFor('sensei')).toEqual(['builder disconnected.', 'builder connected.'])
    expect(dojo.waitingFor('architect')).toEqual([])
  })

  test('the sensei gets a greeting each time it connects, after the mail that waits, and never two', () => {
    const dojo = opened()
    const again = () => {
      dojo.disconnect('sensei')
      dojo.connect('sensei', 'sensei')
      return dojo.waitingFor('sensei')
    }
    const greeting = expect.stringMatching(/^You connected\. /)
    dojo.read('sensei')
    expect(again()).toEqual([greeting])
    expect(again()).toEqual([greeting])
    dojo.read('sensei')
    dojo.disconnect('builder')
    expect(again()).toEqual(['builder disconnected.', greeting])
  })
})

describe('what an agent was told', () => {
  test('an announcement that its session didn’t take is made again, until it is told in another way', () => {
    const dojo = opened()
    let isMissing = true
    dojo.whetherMissed('builder', () => isMissing)
    dojo.write('Are you there?', 'builder')
    dojo.pass(2 * MINUTE)
    expect(dojo.announcements('builder').map(({ accepted }) => accepted)).toEqual([false, false, false])
    isMissing = false
    // The line under its next answer tells it, so nothing interrupts it now.
    expect(dojo.call('builder', 'list_tasks', {}).inboxLine).toContain('1 message pending, from the human.')
    expect(dojo.announcements('builder')).toHaveLength(3)
    dojo.pass(2 * MINUTE)
    expect(dojo.announcements('builder')).toHaveLength(4)
    dojo.read('builder')
    expect(dojo.events('ack').at(-1)?.data).toMatchObject({ cleared: [{ deliveredVia: 'piggyback' }] })
  })

  test('its acknowledgement records how each message first reached it', () => {
    const dojo = opened()
    const send = (text: string) => dojo.do('sensei', 'send', { to: 'builder', text })
    send('By an announcement, since it was quiet.')
    dojo.call('builder', 'list_tasks', {})
    send('On the inbox line of an answer.')
    dojo.call('builder', 'list_tasks', {})
    send('By reading.')
    const [first, ...others] = dojo.waitingWithCodes('builder')
    dojo.call('builder', 'inbox', { view: 'full' })
    expect(dojo.call('builder', 'ack', { messages: first ? [first] : [] })).toMatchObject({
      data: { cleared: 1, remaining: 2 },
    })
    dojo.call('builder', 'ack', { messages: others })
    const ways = dojo.events('ack').flatMap(({ data }) => {
      const { caller, cleared = [] } = data as AckData
      return caller === 'builder' ? cleared.map(({ deliveredVia }) => deliveredVia) : []
    })
    expect(ways).toEqual(['wake', 'piggyback', 'fetch'])
  })

  test('a chat that is gone gets nothing, and the sender learns it', () => {
    const dojo = opened()
    dojo.disconnect('chat')
    expect(dojo.call('sensei', 'send', { to: 'chat', text: 'It is done.' })).toMatchObject({
      ok: false,
      text: "chat isn't connected, so nothing was sent.",
    })
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ agent: 'chat', delivered: false })
  })
})

describe('what an answer takes from the log', () => {
  const messagesOf = (task: ReturnType<ReturnType<typeof createDojo>['call']>) =>
    ((task.ok && task.data) || {}) as { comments: { id: number; text: string }[]; messages?: { text: string }[] }

  test('get_task: the comments, the notes of hand-backs and the messages of this task', () => {
    const dojo = opened()
    for (const title of ['Dark mode', 'New logo']) dojo.do('sensei', 'create_task', { title })
    dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    dojo.do('builder', 'comment', { taskId: 1, text: 'It needs its own colors.' })
    dojo.do('builder', 'comment', { taskId: 2, text: 'And another logo.' })
    dojo.do('builder', 'send', { taskId: 1, text: 'Which blue?' })
    dojo.do('sensei', 'send', { taskId: 1, to: 'builder', text: 'The dark one.' })
    dojo.do('builder', 'hand_back', { taskId: 1, note: 'It is dark now.' })
    const whole = dojo.call('architect', 'get_task', { taskId: 1, messages: true })
    expect(whole).toMatchObject({
      data: {
        subscribers: ['sensei', 'builder'],
        comments: [
          { agent: 'builder', text: 'It needs its own colors.' },
          { agent: 'builder', text: 'It is dark now.' },
        ],
        messages: [
          { from: 'builder', to: 'sensei', text: 'Which blue?' },
          { from: 'sensei', to: 'builder', text: 'The dark one.' },
        ],
      },
    })
    const before = messagesOf(whole).comments[1]?.id
    const older = messagesOf(dojo.call('architect', 'get_task', { taskId: 1, ...(before && { before }) }))
    expect(older.comments).toHaveLength(1)
    expect(older.messages).toBeUndefined()
  })

  test('search: the conversation with the human in both directions, and nothing that agents write to each other', () => {
    const dojo = opened()
    dojo.write('How wide is the zebra?')
    dojo.do('sensei', 'send', { to: 'chat', text: 'The zebra is one meter wide.' })
    dojo.do('sensei', 'send', { to: 'builder', text: 'Draw a penguin.' })
    expect(dojo.call('architect', 'search', { query: 'zebra' })).toMatchObject({
      data: {
        results: [
          {
            source: 'conversation',
            messages: [
              { from: 'human', text: 'How wide is the zebra?' },
              { from: 'sensei', text: 'The zebra is one meter wide.' },
            ],
          },
        ],
      },
    })
    expect(dojo.call('architect', 'search', { query: 'penguin' })).toMatchObject({ data: { results: [] } })
    dojo.loseWiki()
    expect(dojo.call('architect', 'search', { query: 'zebra' })).toMatchObject({ refusal: 'unread-source' })
  })

  test('a playbook whose file is gone is named as missing', () => {
    const dojo = opened()
    const playbook = { type: 'playbook-created', stream: 'playbooks' } as const
    dojo.record('a playbook is there', { ...playbook, data: { id: 'review', content: 'Look twice.', hash: 'a' } })
    dojo.do('sensei', 'create_task', { title: 'Dark mode', playbook: 'review' })
    const attached = () => dojo.call('sensei', 'get_task', { taskId: 1 })
    expect(attached()).toMatchObject({ data: { playbook: { id: 'review', content: 'Look twice.' } } })
    dojo.record('its file is gone', {
      type: 'playbook-removed',
      stream: 'playbooks',
      data: { id: 'review', lastHash: 'a' },
    })
    expect(attached()).toMatchObject({ data: { playbook: { id: 'review', missing: true } } })
  })
})

describe('who somebody is', () => {
  test('files go to an agent, and to a chat only if it takes them', () => {
    const dojo = opened()
    const files = ['/tmp/login.png']
    dojo.do('sensei', 'send', { to: 'builder', text: 'Look.', files })
    expect(dojo.read('builder')).toMatchObject([{ files }])
    expect(dojo.call('sensei', 'send', { to: 'chat', text: 'Look.', files })).toMatchObject({
      refusal: 'takes-no-files',
    })
  })

  test('a name is what it is connected as now', () => {
    const dojo = opened()
    dojo.disconnect('builder')
    dojo.connect('builder', 'user')
    dojo.do('sensei', 'send', { to: 'builder', text: 'Hello.' })
    expect(dojo.steps().at(-1)?.handedOver).toMatchObject({ to: 'builder' })
    dojo.disconnect('chat')
    dojo.connect('chat', 'worker')
    expect(dojo.call('chat', 'create_task', { title: 'Dark mode' })).toMatchObject({
      text: 'Only the sensei can use `create_task`. Ask the sensei with `send`.',
    })
  })

  test('only an agent has a mailbox', () => {
    const dojo = opened()
    for (const caller of ['chat', 'nobody', undefined]) {
      expect(dojo.call(caller, 'inbox', {}), caller).toMatchObject({ ok: false, refusal: 'no-mailbox' })
      const messages = [{ id: 1, code: 'x' }]
      expect(dojo.call(caller, 'ack', { messages }), caller).toMatchObject({ ok: false, refusal: 'no-mailbox' })
    }
    expect(dojo.events('ack').filter(({ data }) => (data as AckData).caller !== 'sensei')).toEqual([])
  })

  test('a message that can’t be told in full says so, and why', () => {
    const dojo = opened()
    dojo.recordOld('trigger-fired', 'triggers', { agent: 'builder', kind: 'agent' })
    for (const view of ['summary', 'full'] as const) {
      dojo.call('builder', 'inbox', { view })
      expect(dojo.steps().at(-1)?.untold, view).toEqual([
        { id: dojo.events().at(-1)?.id ?? 0, why: expect.any(String) },
      ])
    }
  })
})

describe('the clock', () => {
  test('after a restart it starts again, also for an agent that doesn’t come back', () => {
    const dojo = opened()
    dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
    for (let hours = 0; hours < 5; hours += 0.25) {
      dojo.call('builder', 'list_tasks', {})
      dojo.pass(HOUR / 4)
    }
    dojo.restart()
    dojo.connect('sensei', 'sensei')
    dojo.pass(34 * MINUTE)
    expect(dojo.events('worker-status')).toEqual([])
    dojo.pass(MINUTE)
    expect(dojo.events('worker-status')).toMatchObject([
      { data: { agent: 'builder', status: 'down', quietMinutes: 35 } },
    ])
  })

  test('a worker that was idle for hours isn’t asked about a task it got a moment ago', () => {
    const dojo = opened()
    dojo.pass(2 * HOUR)
    dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
    dojo.pass(29 * MINUTE)
    expect(dojo.events('agent-probe')).toEqual([])
    dojo.pass(2 * MINUTE)
    expect(dojo.events('agent-probe')).toHaveLength(1)
  })

  test('the daily list comes once a day, and not again before it was acknowledged', () => {
    const dojo = opened()
    dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    dojo.pass(3 * DAY)
    expect(dojo.events('task-reminder')).toHaveLength(1)
    dojo.read('sensei')
    dojo.pass(HOUR)
    expect(dojo.events('task-reminder')).toHaveLength(2)
    dojo.read('sensei')
    dojo.pass(DAY - HOUR)
    expect(dojo.events('task-reminder')).toHaveLength(2)
  })
})

test('a worker without a task is asked after a day, one that isn’t connected never', () => {
  const dojo = opened()
  dojo.disconnect('architect')
  dojo.read('sensei')
  dojo.pass(DAY - 3 * MINUTE)
  expect(dojo.events('agent-probe', 'worker-status')).toEqual([])
  dojo.pass(HOUR)
  expect(dojo.events('agent-probe').map(({ data }) => data)).toMatchObject([{ agent: 'builder', probeKind: 'idle' }])
  expect(dojo.events('worker-status')).toEqual([])
})

test('what the log’s file has beyond the state isn’t in an answer yet', () => {
  const dojo = opened()
  dojo.do('sensei', 'create_task', { title: 'Dark mode' })
  dojo.do('builder', 'comment', { taskId: 1, text: 'It needs its own colors.' })
  dojo.do('builder', 'comment', { taskId: 1, text: 'And another logo.' })
  dojo.writeAhead({
    type: 'task-comment',
    stream: 'task-1',
    data: { agent: 'architect', role: 'worker', text: 'Later.' },
  })
  const texts = [{ text: 'It needs its own colors.' }, { text: 'And another logo.' }]
  const task = dojo.call('builder', 'get_task', { taskId: 1 })
  expect(task).toMatchObject({ data: { comments: texts } })
  const found = (query: string) => dojo.call('builder', 'search', { query })
  for (const query of ['colors', 'logo']) {
    expect(found(query), query).toMatchObject({ data: { results: [{ source: 'task', taskId: 1 }] } })
  }
  expect(found('later')).toMatchObject({ data: { results: [] } })
})

test('a task of an older log is with its queue, and the queue hears of it', () => {
  const dojo = opened()
  dojo.recordOld('task-created', 'task-1', { title: 'Dark mode', description: '', queue: 'builder', actor: 'api' })
  expect(dojo.task(1).owner).toBe('builder')
  expect(dojo.waitingFor('builder')).toHaveLength(1)
})

test('a long day: nothing is lost, nothing is answered twice, and nobody is told without end', () => {
  const dojo = opened()
  const rng = createRng(1755)
  dojo.connect('mute')
  dojo.do('sensei', 'send', { to: 'mute', text: 'You will not read this.' })
  dojo.whenAnnounced('sensei', () => dojo.read('sensei'))
  // The builder misses announcements, and at times hears one and does nothing.
  dojo.whetherMissed('builder', () => rng.chance(0.3))
  for (const agent of ['builder', 'architect']) {
    dojo.whenAnnounced(agent, () => {
      if (agent === 'builder' && rng.chance(0.3)) return
      for (const { text, quote } of dojo.read(agent)) {
        if (text.startsWith('The sensei wrote')) dojo.do(agent, 'send', { text: `${quote} Done.` })
      }
    })
  }

  const asked: string[] = []
  const workers = ['builder', 'architect']
  let tasks = 0
  for (let round = 0; round < 38; round++) {
    const to = rng.pick(workers)
    asked.push(`${to} ${round}.`)
    dojo.do('sensei', 'send', { to, text: `${round}.` })
    if (rng.chance(0.3)) dojo.write(`Question ${round}`, rng.pick(['sensei', ...workers]))
    if (rng.chance(0.4)) {
      const taskId = ++tasks
      dojo.do('sensei', 'create_task', { title: `Job ${taskId}` })
      dojo.do('sensei', 'assign_task', { taskId, owner: to })
      dojo.do('sensei', 'subscribe_agent', { taskId, agent: to === 'builder' ? 'architect' : 'builder' })
      dojo.do('sensei', 'comment', { taskId, text: 'Here is what you need to know.' })
    }
    dojo.pass(30 * MINUTE)
  }
  dojo.pass(HOUR)

  const answers = dojo.events('send').flatMap(({ data }) => {
    const { from, text } = data as { from: string; text: string }
    return text.endsWith(' Done.') ? [`${from} ${text.replace(' Done.', '')}`] : []
  })
  expect(answers.toSorted()).toEqual(asked.toSorted())
  for (const agent of ['sensei', ...workers]) expect(dojo.waitingFor(agent)).toEqual([])

  // The one that never reads is told again after 2, 5 and 10 minutes, and then every 10.
  const times = dojo.announcements('mute').map(({ at }) => at)
  const late = times.slice(1).map((at, i) => at - (times[i] ?? 0) - ([2, 5][i] ?? 10) * MINUTE)
  counted('repeats', late.length, 100)
  expect(Math.min(...late)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...late)).toBeLessThan(2 * MINUTE)

  const { pairsCreated, observedJointHolds } = dojo.check()
  counted('messages', pairsCreated, 100)
  counted('events for several agents', observedJointHolds, 10)
})
