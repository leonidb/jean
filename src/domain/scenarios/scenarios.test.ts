/** Nine things that happen in a dojo, played from the call to the message. Each one
 *  checks only what it is about; what a single module promises is in its own suite. */

import { expect } from 'bun:test'
import { DAY, HOUR, MINUTE, scenario } from './dojo.ts'

const LOGIN = '"Faster login page"'

scenario('A task from its creation to done', (dojo) => {
  const description = 'It should be there in half a second.'
  expect(dojo.do('sensei', 'create_task', { title: 'Faster login page', description })).toBe(
    `Created task 1: ${LOGIN}. It is in todo and has no owner.`,
  )
  expect(dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })).toBe(
    `Task 1 is with builder: ${LOGIN}. It is in todo.`,
  )
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  expect(dojo.task(1)).toMatchObject({ status: 'in-progress', owner: 'builder' })

  expect(dojo.read('builder').map(({ text }) => text)).toEqual([
    `The sensei assigned task 1 to you: ${LOGIN}. Status: todo. Don't start until task 1 is in progress.`,
    `The sensei set task 1 from todo to in progress: ${LOGIN}. Owner: you. Load task 1 and start.`,
  ])
  expect(dojo.call('builder', 'get_task', { taskId: 1 })).toMatchObject({ data: { description } })
  expect(dojo.do('builder', 'comment', { taskId: 1, text: 'The form waited for the session check.' })).toBe(
    'Recorded on task 1. It goes to the sensei.',
  )
  const note = 'The form shows in 0.4 seconds. The task can be closed.'
  dojo.do('builder', 'hand_back', { taskId: 1, note })

  // It is the sensei's now, and still in progress: only the owner changed.
  expect(dojo.task(1)).toMatchObject({ status: 'in-progress', owner: 'sensei', previousOwners: ['builder'] })
  expect(dojo.read('sensei').at(-1)).toMatchObject({
    text: `builder handed task 1 back to you: ${LOGIN}. Status: in progress.`,
    quote: note,
  })
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'in-progress', to: 'done' })
  expect(dojo.read('builder').map(({ text }) => text)).toEqual([
    `The sensei set task 1 from in progress to done: ${LOGIN}. Owner: the sensei.`,
  ])
  expect(dojo.waitingFor('sensei')).toEqual([])
})

scenario('A worker asks and goes on', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  dojo.read('builder')
  const before = dojo.task(1)

  const text = 'Should the form also work without JavaScript?'
  dojo.do('builder', 'send', { text, taskId: 1 })
  expect(dojo.read('sensei')).toMatchObject([{ text: `builder wrote, about task 1: ${LOGIN}.`, quote: text }])
  dojo.pass(10 * MINUTE)
  dojo.do('sensei', 'send', { to: 'builder', text: 'No, it needs it.', taskId: 1 })
  expect(dojo.read('builder')).toMatchObject([{ quote: 'No, it needs it.' }])
  // A question changes nothing about the task.
  expect(dojo.task(1)).toEqual(before)

  // The second time nobody answers, and the builder stops.
  dojo.do('builder', 'send', { text: 'How long may a session last?', taskId: 1 })
  dojo.pass(29 * MINUTE)
  expect(dojo.waitingFor('builder')).toEqual([])
  dojo.pass(MINUTE)
  const [question] = dojo.waitingFor('builder')
  expect(question).toStartWith(`Are you still working on task 1, ${LOGIN}?`)
  expect(question).toContain('If you are waiting for an answer, send your question again.')
  dojo.read('builder')
  dojo.do('builder', 'send', { text: 'I still need to know how long a session may last.', taskId: 1 })
  dojo.pass(20 * MINUTE)
  expect(dojo.waitingFor('sensei')).toHaveLength(2)
  // It answered the question, so the sensei hears only from the builder.
  expect(dojo.events('worker-status')).toEqual([])
})

scenario('Only the human can answer, so the task waits', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  dojo.read('builder')
  dojo.do('builder', 'send', { text: 'May I drop the old browsers?', taskId: 1 })
  dojo.read('sensei')

  const question = 'May the login page stop working in browsers from before 2022?'
  expect(dojo.do('sensei', 'send', { to: 'chat', text: question, taskId: 1 })).toBe('Sent to chat.')
  expect(dojo.steps().at(-1)?.handedOver).toMatchObject({ to: 'chat', text: question })
  expect(
    dojo.do('sensei', 'set_task_status', {
      taskId: 1,
      from: 'in-progress',
      to: 'waiting',
      waitingFor: 'human',
      waitingNote: 'Which browsers it has to work in.',
    }),
  ).toBe(`Task 1 went from in progress to waiting for the human: ${LOGIN}. builder owns it.`)
  expect(dojo.read('builder')).toMatchObject([{ quote: 'Which browsers it has to work in.' }])

  // The builder is asked nothing while its task waits, and keeps it.
  dojo.pass(5 * HOUR)
  expect(dojo.events('agent-probe')).toEqual([])
  expect(dojo.task(1)).toMatchObject({ status: 'waiting', waitingFor: 'human', owner: 'builder' })

  dojo.write('Yes, that is fine.')
  expect(dojo.read('sensei')).toMatchObject([
    { text: 'The human wrote, through chat. Answer there, with `send`.', quote: 'Yes, that is fine.' },
  ])
  dojo.do('sensei', 'send', { to: 'builder', text: 'Yes, drop everything from before 2022.', taskId: 1 })
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'waiting', to: 'in-progress' })
  expect(dojo.read('builder').at(-1)?.text).toBe(
    `The sensei set task 1 from waiting to in progress: ${LOGIN}. Owner: you. Load task 1 and start.`,
  )
  expect(dojo.task(1).waitingFor).toBeUndefined()
})

scenario('Waiting for something outside until a date', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'New certificate' })
  dojo.do('sensei', 'create_task', { title: 'Dark mode' })
  dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  dojo.do('sensei', 'assign_task', { taskId: 2, owner: 'architect' })
  dojo.do('sensei', 'set_task_status', {
    taskId: 1,
    from: 'todo',
    to: 'waiting',
    waitingFor: 'external',
    waitingNote: 'The provider sends it by mail.',
    waitingUntil: '2026-03-05T09:00:00+01:00',
  })
  expect(dojo.task(1).waitingUntil).toBe('2026-03-05T08:00:00.000Z')
  const heard: string[] = []
  dojo.whenAnnounced('sensei', () => heard.push(...dojo.read('sensei').map(({ text }) => text)))
  for (const worker of ['builder', 'architect']) {
    dojo.read(worker)
    dojo.whenAnnounced(worker, () => dojo.read(worker))
  }

  // The daily list has the one that nobody looked at, not the one that has a date.
  dojo.pass(2 * DAY)
  expect(dojo.events('task-reminder').length).toBeGreaterThan(0)
  for (const { data } of dojo.events('task-reminder')) expect(data).toMatchObject({ taskIds: [2] })

  const due = 'The time set for task 1 has come: "New certificate". Status: waiting for something outside.'
  expect(heard).not.toContain(due)
  dojo.pass(Date.parse('2026-03-05T08:00:00Z') - dojo.now())
  // It is said once, and what follows is the sensei's to decide.
  dojo.pass(HOUR)
  expect(heard.filter((text) => text === due)).toHaveLength(1)
  expect(dojo.task(1).status).toBe('waiting')
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'waiting', to: 'in-progress' })
  expect(dojo.task(1)).toMatchObject({ status: 'in-progress', owner: 'builder' })
})

scenario('From the builder to the architect', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  dojo.read('builder')

  expect(dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'architect' })).toBe(
    `Task 1 went from builder to architect: ${LOGIN}. It is in progress.`,
  )
  expect(dojo.task(1)).toMatchObject({ status: 'in-progress', owner: 'architect', previousOwners: ['builder'] })
  expect(dojo.waitingFor('architect')).toEqual([
    `The sensei assigned task 1 to you: ${LOGIN}. Status: in progress. Load task 1 and start.`,
  ])
  expect(dojo.waitingFor('builder')).toEqual([
    `The sensei assigned task 1 to architect: ${LOGIN}. Status: in progress.`,
  ])
  dojo.read('architect')
  dojo.read('builder')

  // The builder goes on hearing about it, until the sensei ends that.
  dojo.do('architect', 'comment', { taskId: 1, text: 'The session check can run later.' })
  expect(dojo.read('builder')).toMatchObject([{ text: `architect commented on task 1: ${LOGIN}.` }])
  dojo.do('sensei', 'unsubscribe_agent', { taskId: 1, agent: 'builder' })
  dojo.do('architect', 'comment', { taskId: 1, text: 'It does now.' })
  expect(dojo.waitingFor('builder')).toEqual([])
  expect(dojo.waitingFor('sensei')).toHaveLength(2)
})

scenario('A worker goes quiet', (dojo) => {
  for (const [taskId, owner] of [
    [1, 'builder'],
    [2, 'architect'],
  ] as const) {
    dojo.do('sensei', 'create_task', { title: taskId === 1 ? 'Faster login page' : 'Dark mode' })
    dojo.do('sensei', 'assign_task', { taskId, owner })
    dojo.do('sensei', 'set_task_status', { taskId, from: 'todo', to: 'in-progress' })
    dojo.read(owner)
  }
  // One hangs, the other's session is gone.
  dojo.disconnect('architect')
  dojo.read('sensei')

  dojo.pass(30 * MINUTE)
  expect(dojo.waitingFor('builder')).toHaveLength(1)
  expect(dojo.waitingFor('architect')).toEqual([])
  expect(dojo.waitingFor('sensei')).toEqual([])
  dojo.pass(5 * MINUTE)
  const quiet = (agent: string, task: string, session: string) =>
    `${agent} made no call to Jean for 35 minutes. Task ${task}, was in progress with ${agent}. Its session ${session} connected.`
  expect(dojo.waitingFor('sensei').toSorted()).toEqual([
    quiet('architect', '2, "Dark mode"', "wasn't"),
    quiet('builder', `1, ${LOGIN}`, 'was'),
  ])
  dojo.read('sensei')

  // Nothing is said twice, however long it takes.
  dojo.pass(3 * HOUR)
  expect(dojo.events('agent-probe')).toHaveLength(1)
  expect(dojo.waitingFor('sensei')).toEqual([])

  dojo.read('builder')
  dojo.connect('architect')
  dojo.pass(MINUTE)
  expect(dojo.waitingFor('sensei').toSorted()).toEqual(['architect connected.', 'builder made a call to Jean again.'])
})

scenario('The human writes while the sensei is busy', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  dojo.do('builder', 'send', { text: 'I have time for something new.' })
  // The sensei makes calls, so the builder's message can wait. Each answer names it.
  expect(dojo.announcements('sensei')).toEqual([])
  expect(dojo.call('sensei', 'list_tasks', {}).inboxLine).toStartWith('[inbox] 1 message pending. ')

  dojo.write('The shop is down!')
  expect(dojo.announcements('sensei').map(({ text }) => text)).toEqual([
    '2 messages pending, at least one from the human. Read with the inbox tool; acking is what clears them.',
  ])
  expect(dojo.call('sensei', 'list_tasks', {}).inboxLine).toStartWith('[inbox] 2 messages pending, 1 from the human.')
  // It hears of it once, not after every call, and reads the human first.
  expect(dojo.announcements('sensei')).toHaveLength(1)
  expect(dojo.read('sensei').map(({ quote }) => quote)).toEqual(['The shop is down!', 'I have time for something new.'])

  dojo.do('sensei', 'send', { to: 'chat', text: 'I am looking at it.' })
  dojo.pass(HOUR)
  expect(dojo.announcements('sensei')).toHaveLength(1)
})

scenario('A call that is refused', (dojo) => {
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  const [before, events] = [dojo.task(1), dojo.events().length]
  const refused = (...[agent, tool, fields]: Parameters<typeof dojo.call>) => {
    const answer = dojo.call(agent, tool, fields)
    expect(answer.ok).toBe(false)
    return answer
  }

  const start = { taskId: 1, from: 'todo', to: 'in-progress' }
  const forbidden = refused('builder', 'set_task_status', start)
  expect(forbidden.text).toBe('Only the sensei can use `set_task_status`. Ask the sensei with `send`.')
  // Its mail is named all the same.
  expect(forbidden.inboxLine).toStartWith('[inbox] 1 message pending. ')
  expect(refused('sensei', 'set_task_status', { ...start, from: 'waiting' }).text).toBe(
    "Task 1 isn't waiting. It is in todo since 2 March, and builder owns it. Nothing was changed.",
  )
  expect(refused('builder', 'comment', { taskId: 7, text: 'Done.' })).toMatchObject({
    text: 'There is no task 7.',
    refusal: 'unknown-task',
  })
  expect(refused('sensei', 'assign_task', { taskId: 1, owner: 'bulider' }).text).toBe(
    'No agent called bulider has ever connected.',
  )
  expect(refused('sensei', 'create_task', { name: 'Dark mode' }).text).toStartWith('create_task has no field `name`.')
  expect(dojo.task(1)).toEqual(before)
  expect(dojo.events()).toHaveLength(events)
})

scenario('Something learned is memorized and found', (dojo) => {
  const text = 'The login form has to show before the session check, or it feels slow.'
  dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  expect(dojo.do('builder', 'memorize', { text, taskId: 1 })).toBe('Memorized, from task 1.')
  // Nobody is told, and everybody can find it at once.
  expect(dojo.waitingFor('sensei')).toEqual([])
  const found = () => {
    const answer = dojo.call('architect', 'search', { query: 'session check' })
    return answer.ok ? answer.data : answer.text
  }
  expect(found()).toEqual({
    results: [{ source: 'memory', time: expect.any(String), agent: 'builder', text, taskId: 1 }],
  } as never)

  // At night the librarian works it into the wiki. From then on it is found there.
  const file = '/home/me/shop/.jean/context/login.md'
  const description = 'How the login page works.'
  dojo.consolidate({
    id: 'wiki-login',
    found: { source: 'wiki', file, description },
    title: 'login',
    description,
    headings: '',
    body: 'The form shows first, and the session check comes after it.',
  })
  dojo.record('the librarian reports', {
    type: 'wiki-consolidated',
    stream: 'system',
    data: { pagesCreated: 1, pagesUpdated: 0, queued: true },
  })
  expect(found()).toEqual({
    results: [{ source: 'wiki', file, description, snippet: expect.stringContaining('session check') }],
  } as never)
  expect(dojo.waitingFor('sensei')).toEqual(['The librarian updated the wiki: 0 pages changed, 1 new.'])
})
