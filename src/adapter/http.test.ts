/** Every address: that it reaches its command, who counts as the caller, and how a
 *  refusal looks. What a command decides and says is held by the domain's own suites. */

import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commands } from '../domain/commands/index.ts'
import type { ToolName } from '../domain/contracts/commands.ts'
import { probeInfra } from '../probe.ts'
import { type Dojo, openDojo, until } from './fixture.ts'

const LOGIN = '"Faster login page"'

/** The sensei and two workers, with task 1 in progress at the builder. */
async function opened(): Promise<Dojo> {
  const dojo = await openDojo()
  await dojo.connect('sensei', 'sensei')
  await dojo.connect('builder')
  await dojo.connect('architect')
  await dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  await dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  await dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  for (const agent of ['sensei', 'builder', 'architect']) await dojo.read(agent)
  return dojo
}

describe('the tools', () => {
  test('each command at its address does what it says', async () => {
    const dojo = await opened()
    const before = dojo.events().length
    const said = [
      await dojo.do('sensei', 'create_task', { title: 'Dark mode' }),
      await dojo.do('sensei', 'assign_task', { taskId: 2, owner: 'architect' }),
      await dojo.do('sensei', 'set_task_status', { taskId: 2, from: 'todo', to: 'in-progress' }),
      await dojo.do('sensei', 'update_task', { taskId: 2, title: 'Dark colors' }),
      await dojo.do('sensei', 'subscribe_agent', { taskId: 2, agent: 'builder' }),
      await dojo.do('sensei', 'unsubscribe_agent', { taskId: 2, agent: 'builder' }),
      await dojo.do('architect', 'comment', { taskId: 2, text: 'The logo needs a light one.' }),
      await dojo.do('architect', 'send', { text: 'Which blue?', taskId: 2 }),
      await dojo.do('architect', 'hand_back', { taskId: 2, note: 'It is done.' }),
      await dojo.do('architect', 'memorize', { text: 'Dark pages need a light logo.', taskId: 2 }),
    ]
    expect(said).toEqual([
      'Created task 2: "Dark mode". It is in todo and has no owner.',
      'Task 2 is with architect: "Dark mode". It is in todo.',
      'Task 2 went from todo to in progress: "Dark mode". architect owns it.',
      'Changed the title of task 2.',
      'builder is subscribed to task 2.',
      "builder isn't subscribed to task 2 any more.",
      'Recorded on task 2. It goes to the sensei.',
      'Sent to the sensei.',
      'Task 2 is with the sensei: "Dark colors".',
      'Memorized, from task 2.',
    ])
    const kinds = dojo.events().slice(before)
    expect(new Set(kinds.map(({ type }) => type))).toEqual(
      new Set([
        'task-created',
        'task-subscribed',
        'task-handed',
        'task-status',
        'task-updated',
        'task-unsubscribed',
        'task-comment',
        'send',
        'memory',
      ]),
    )
  })

  test('the ones that read have their fields in the address', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Is it much?', taskId: 1 })
    const get = (path: string) => dojo.request('GET', path, { as: 'builder' })
    expect(await get('/tasks/1')).toMatchObject({ status: 200, body: { id: 1, owner: 'builder' } })
    expect((await get('/tasks/001?messages=true')).body).toMatchObject({ id: 1, messages: [{ text: 'Is it much?' }] })
    expect((await get('/tasks?status=in-progress&owner=builder')).body).toMatchObject({
      text: expect.stringContaining(`1 ${LOGIN}`),
      tasks: [{ id: 1 }],
    })
    expect((await get('/context/search?query=login&limit=1')).body).toMatchObject({ results: [{ taskId: 1 }] })

    const { body } = await get('/inbox?view=full')
    const { id, code } = (body.messages as { id: number; code: string }[])[0] ?? { id: 0, code: '' }
    expect((await get(`/inbox?view=full&ids=${id},9999`)).body).toMatchObject({ messages: [{ id }], missing: [9999] })
    expect((await get('/inbox')).body).toMatchObject({ summary: [{ id, quote: 'Is it much?' }] })
    expect((await dojo.call('builder', 'ack', { messages: [{ id, code }] })).body).toEqual({ cleared: 1, remaining: 0 })
  })

  test('the wiki is part of a search, and one that can’t be read makes no empty result', async () => {
    const dojo = await opened()
    const wiki = join(dojo.dir, 'context')
    mkdirSync(wiki)
    writeFileSync(join(wiki, 'cookies.md'), '---\ntitle: Cookies\n---\n\nThey last for thirty days.\n')
    // These two name every page.
    for (const name of ['index.md', 'log.md']) writeFileSync(join(wiki, name), '# Cookies\n\nSee cookies.md.\n')
    const search = () => dojo.call('builder', 'search', { query: 'cookies' })
    expect((await search()).body).toMatchObject({ results: [{ file: join(wiki, 'cookies.md') }] })
    rmSync(wiki, { recursive: true })
    writeFileSync(wiki, 'no folder')
    expect(await search()).toMatchObject({
      status: 503,
      body: { error: "The wiki can't be read, so nothing was searched. Try again.", refusal: 'unread-source' },
    })
  })
})

describe('the inbox line', () => {
  const FIELDS: Record<ToolName, Record<string, unknown>> = {
    create_task: { title: 'Dark mode' },
    assign_task: { taskId: 1, owner: 'architect' },
    set_task_status: { taskId: 1, from: 'in-progress', to: 'done' },
    update_task: { taskId: 1, title: 'Login page' },
    subscribe_agent: { taskId: 1, agent: 'architect' },
    unsubscribe_agent: { taskId: 2, agent: 'architect' },
    hand_back: { taskId: 1, note: 'Done.' },
    comment: { taskId: 1, text: 'Half of it is there.' },
    send: { text: 'Go on?' },
    get_task: { taskId: 1 },
    list_tasks: {},
    search: { query: 'login' },
    inbox: {},
    ack: { messages: [{ id: 1, code: 'wrong' }] },
    memorize: { text: 'Pages load slowly at night.' },
    infra: { method: 'GET', path: '/agents' },
  }
  const TOOLS = (['sensei', 'worker'] as const).flatMap((role) =>
    commands.toolsFor(role).map(({ name }) => [name, role === 'sensei' ? 'sensei' : 'builder'] as const),
  )

  test.each(TOOLS)('comes with every answer of %s to the %s, done or refused', async (tool, agent) => {
    const dojo = await opened()
    await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    await dojo.do('sensei', 'subscribe_agent', { taskId: 2, agent: 'architect' })
    await dojo.request('POST', '/send', { body: { from: 'cli', to: agent, text: 'Are you there?' } })
    const fields = agent === 'sensei' && tool === 'send' ? { ...FIELDS.send, to: 'builder' } : FIELDS[tool]
    const line = expect.stringContaining('1 message pending')
    expect(await dojo.call(agent, tool, fields)).toMatchObject({ status: 200, inboxLine: line })
    const wrong = tool === 'infra' ? { method: 'GET', path: '/agents?colour=red' } : { ...fields, colour: 'red' }
    expect(await dojo.call(agent, tool, wrong)).toMatchObject({ status: 400, inboxLine: line })
  })

  test('counts as a way to its reader, as reading it does, and the record of the ack has it', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    await dojo.do('builder', 'comment', { taskId: 1, text: 'Half of it is there.' })
    await dojo.read('builder')
    const { id } = dojo.events('send')[0] ?? {}
    expect(dojo.events('ack').at(-1)?.data).toMatchObject({ cleared: [{ eventId: id, deliveredVia: 'piggyback' }] })
    await dojo.do('sensei', 'send', { to: 'builder', text: 'And now?' })
    await dojo.read('builder')
    expect(dojo.events('ack').at(-1)?.data).toMatchObject({ cleared: [{ deliveredVia: 'fetch' }] })
  })

  test('is the caller’s, and nobody else’s', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    const permissions = await dojo.request('GET', '/permissions?agent=builder', { as: 'sensei' })
    expect(permissions.inboxLine).toBeNull()
    expect((await dojo.request('GET', '/tasks/1')).inboxLine).toBeNull()
    expect((await dojo.request('GET', '/nothing', { as: 'builder' })).inboxLine).toContain('1 message pending')
  })
})

describe('the caller', () => {
  test('is who the header names, whatever is in the name', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.connect('Zoë 2')
    await dojo.do('Zoë 2', 'send', { text: 'Hello.' })
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ from: 'Zoë 2' })
  })

  test('is the command line under a name of its own', async () => {
    const dojo = await opened()
    const status = { taskId: 1, from: 'in-progress', to: 'done' }
    expect((await dojo.call('cli', 'set_task_status', status)).status).toBe(200)
    expect(dojo.events('task-status').at(-1)?.data).toMatchObject({ actor: 'cli' })
  })

  test('without a name it is the human’s own tooling, which may do everything', async () => {
    const dojo = await opened()
    const status = { taskId: 1, from: 'in-progress', to: 'done' }
    expect(await dojo.request('POST', '/commands/set_task_status', { body: status })).toMatchObject({ status: 200 })
    expect(dojo.events('task-status').at(-1)?.data).toMatchObject({ actor: 'api' })
    await dojo.request('POST', '/commands/comment', { body: { taskId: 1, text: 'Well done.' } })
    expect(dojo.events('task-comment').at(-1)?.data).toMatchObject({ agent: 'api', role: 'user' })
    expect(await dojo.request('GET', '/inbox')).toMatchObject({ status: 409, body: { refusal: 'no-mailbox' } })
  })

  test('with a name and no version it has an old plugin, and nothing is done', async () => {
    const dojo = await opened()
    const before = dojo.events().length
    const headers = { 'x-jean-agent': 'builder' }
    expect(
      await dojo.request('POST', '/commands/comment', { headers, body: { taskId: 1, text: 'Hm.' } }),
    ).toMatchObject({
      status: 426,
      body: {
        error: 'This session runs an older Jean than the server. Close this session and start the agent again.',
      },
    })
    expect(dojo.events()).toHaveLength(before)
  })
})

describe('a refusal', () => {
  const NOT_THERE = 'There is no task 7.'
  const CASES: [string, string, unknown, number, string, string?][] = [
    ['POST', '/commands/comment', { taskId: 7, text: 'Hm.' }, 404, NOT_THERE, 'unknown-task'],
    ['GET', '/tasks/7', undefined, 404, NOT_THERE, 'unknown-task'],
    ['GET', '/tasks/seven', undefined, 400, '`taskId` is a whole number.'],
    ['GET', '/tasks/', undefined, 400, 'get_task needs `taskId`.'],
    ['GET', '/tasks?queue=builder', undefined, 400, 'list_tasks has no field `queue`. Its fields: status, owner.'],
    ['POST', '/commands/comment', { taskId: 1 }, 400, 'comment needs `text`.'],
    [
      'POST',
      '/commands/comment?colour=red',
      { taskId: 1, text: 'Hm.' },
      400,
      'comment has no field `colour`. Its fields: taskId, text.',
    ],
    [
      'POST',
      '/commands/create_task',
      { title: 'Dark mode' },
      400,
      'Only the sensei can use `create_task`. Ask the sensei with `send`.',
    ],
    [
      'POST',
      '/commands/subscribe_agent',
      { taskId: 1, agent: 'bulider' },
      409,
      'No agent called bulider has ever connected.',
      'not-a-mailbox-holder',
    ],
    ['GET', '/tasks?owner=bulider', undefined, 409, 'No agent called bulider has ever connected.', 'not-an-agent'],
    ['POST', '/commands/creat_task', {}, 404, 'There is no POST /commands/creat_task.'],
    ['GET', '/commands/comment', undefined, 404, 'There is no GET /commands/comment.'],
    ['PATCH', '/tasks/1/status', { status: 'done' }, 404, 'There is no PATCH /tasks/1/status.'],
    [
      'GET',
      '/history?taskID=1',
      undefined,
      400,
      '/history has no field `taskID`. Its fields: taskId, stream, last, raw, diagnostics.',
    ],
    ['GET', '/history?taskId=7', undefined, 404, NOT_THERE, 'unknown-task'],
    ['GET', '/history?taskId=seven', undefined, 400, '`taskId` is a whole number.'],
    ['GET', '/history?last=many', undefined, 400, '`last` is a whole number.'],
    [
      'GET',
      '/permissions?agent=bulider',
      undefined,
      409,
      'No agent called bulider has ever connected.',
      'not-an-agent',
    ],
    ['GET', '/playbooks/reviw', undefined, 404, 'There is no playbook reviw. This dojo has none.', 'unknown-playbook'],
  ]
  for (const [method, path, body, status, error, refusal] of CASES) {
    test(`${method} ${path} ${JSON.stringify(body) ?? ''} is ${status}`, async () => {
      const dojo = await opened()
      const before = dojo.events().length
      const as = path.endsWith('create_task') ? 'builder' : 'sensei'
      const got = await dojo.request(method, path, { as, body })
      expect(got).toMatchObject({ status, body: refusal === undefined ? { error } : { error, refusal } })
      expect(dojo.events()).toHaveLength(before)
    })
  }

  test('for what is no JSON says so', async () => {
    const dojo = await opened()
    for (const body of ['{"taskId": 1', '[1]', '']) {
      const got = await dojo.request('POST', '/commands/comment', { as: 'builder', body })
      expect(got, body).toMatchObject({ status: 400, body: { error: '`body` is a JSON object.' } })
    }
  })

  test('when the log can’t be written, and nothing counts as done', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    const { body } = await dojo.call('builder', 'inbox', { view: 'full' })
    const [message] = body.messages as { id: number; code: string }[]
    const log = join(dojo.dir, 'history.jsonl')
    const kept = await Bun.file(log).text()
    rmSync(log)
    mkdirSync(log)
    const messages = [{ id: message?.id, code: message?.code }]
    const failed = await dojo.call('builder', 'ack', { messages })
    expect(failed.status).toBe(503)
    expect(failed.body.error).toMatch(/^Jean couldn't finish this: .*EISDIR.* Try again\.$/)
    expect(failed.inboxLine).toContain('1 message pending')
    rmSync(log, { recursive: true })
    writeFileSync(log, kept)
    expect((await dojo.call('builder', 'ack', { messages })).body).toEqual({ cleared: 1, remaining: 0 })
  })
})

describe('calls at the same moment', () => {
  test('two new tasks get two numbers', async () => {
    const dojo = await opened()
    const titles = ['Dark mode', 'New logo', 'Shorter texts']
    const said = await Promise.all(titles.map((title) => dojo.do('sensei', 'create_task', { title })))
    expect(said.map((text) => text.split(':')[0]).sort()).toEqual([
      'Created task 2',
      'Created task 3',
      'Created task 4',
    ])
  })

  test('of two that change the same status one gets through', async () => {
    const dojo = await opened()
    const close = () => dojo.call('sensei', 'set_task_status', { taskId: 1, from: 'in-progress', to: 'done' })
    const got = await Promise.all([close(), close()])
    expect(got.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(dojo.events('task-status').filter(({ data }) => (data as { to: string }).to === 'done')).toHaveLength(1)
  })
})

describe('POST /send', () => {
  const send = (dojo: Dojo, body: unknown) => dojo.request('POST', '/send', { body })

  test('brings a message from who isn’t an agent', async () => {
    const dojo = await opened()
    expect(await send(dojo, { from: 'cli', to: 'builder', text: 'Look at task 1.', taskId: 1 })).toMatchObject({
      status: 200,
      body: { text: 'Sent to builder. builder owns task 1.' },
    })
    expect(await dojo.read('builder')).toMatchObject([{ quote: 'Look at task 1.', taskId: 1 }])
  })

  test('from an older Jean has a task’s number as text, and one that is no task here is left out', async () => {
    const dojo = await opened()
    await send(dojo, { from: 'cli', to: 'builder', text: 'One.', taskId: '001' })
    await send(dojo, { from: 'cli', to: 'builder', text: 'Two.', taskId: '207' })
    const [one, two] = await dojo.read('builder')
    expect(one).toMatchObject({ quote: 'One.', taskId: 1 })
    expect(two?.quote).toBe('Two.')
    expect(two).not.toHaveProperty('taskId')
  })

  test.each([
    [{ to: 'builder', text: 'Hm.' }, 400, '/send needs `from`.'],
    [{ from: 'cli', to: 'builder', text: 'Hm.', agent: 'x' }, 400, '/send has no field `agent`.'],
    [{ from: 'cli', to: 'bulider', text: 'Hm.' }, 409, 'No agent called bulider has ever connected.'],
    [{ from: 'cli', to: 'builder', text: 'Hm.', files: ['/no/such.png'] }, 409, 'There is no file /no/such.png.'],
  ])('%j is refused', async (body, status, error) => {
    const dojo = await opened()
    const before = dojo.events().length
    const got = await send(dojo, body)
    expect(got.status).toBe(status)
    expect(String(got.body.error)).toStartWith(error)
    expect(dojo.events()).toHaveLength(before)
  })
})

describe('what the sensei and the command line read', () => {
  test('/agents: who is connected, since when it is quiet, and what it has', async () => {
    const dojo = await opened()
    await dojo.connect('late')
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    const { agents } = (await dojo.request('GET', '/agents')).body as { agents: { name: string }[] }
    const row = (name: string) => agents.find((agent) => agent.name === name)
    expect(row('builder')).toEqual({
      name: 'builder',
      role: 'worker',
      lastCallAt: expect.stringMatching(/Z$/),
      openTasks: 1,
      pending: 1,
    } as never)
    expect(row('late')).toEqual({ name: 'late', role: 'worker', openTasks: 0, pending: 0 } as never)
  })

  test('/board: every task, the closed ones too', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'in-progress', to: 'done' })
    await dojo.do('sensei', 'create_task', { title: 'Dark mode', description: 'Everywhere.' })
    expect((await dojo.request('GET', '/board')).body).toMatchObject({
      tasks: [
        { id: 1, status: 'done', owner: 'builder' },
        { id: 2, status: 'todo', description: 'Everywhere.' },
      ],
    })
  })

  test('/history: a task’s events or the last ones, and permission requests only if asked for', async () => {
    const dojo = await opened()
    for (const agent of ['architect', 'builder']) {
      await dojo.server().recordEvent('permission-request', `agent-${agent}`, { agent, tool: 'Bash', input: {} })
    }
    const events = async (query: string) =>
      (await dojo.request('GET', `/history?${query}`)).body.events as { type: string; stream: string }[]
    expect((await events('taskId=001')).map(({ type }) => type)).toEqual(
      dojo
        .events()
        .filter(({ stream }) => stream === 'task-1')
        .map(({ type }) => type),
    )
    expect(await events('last=1')).not.toMatchObject([{ type: 'permission-request' }])
    // As a person reads them, what each is about stands beside it.
    expect((await events('taskId=1&last=1'))[0]).toMatchObject({ taskId: 1 })
    expect(await events('last=1&diagnostics=true')).toMatchObject([{ type: 'permission-request' }])
    expect(await events('last=1&raw=true&diagnostics=true')).toEqual(dojo.events().slice(-1))
    expect((await dojo.request('GET', '/permissions?agent=builder')).body).toEqual({
      permissions: { builder: { Bash: { count: 1, samples: [{}] } } },
    })
  })

  test('/: which dojo’s server this is, so that `jean` finds it', async () => {
    const dojo = await opened()
    expect(await probeInfra(dojo.server().port)).toMatchObject({ name: 'jean-infra', dataDir: dojo.dir })
  })

  test('/status: who is there and how much waits', async () => {
    const dojo = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    expect((await dojo.request('GET', '/status')).body).toMatchObject({
      dataDir: dojo.dir,
      agents: [{ name: 'sensei' }, { name: 'builder' }, { name: 'architect' }],
      pendingEvents: 1,
      bridge: { configured: false },
    })
  })
})

describe('the memories that aren’t in the wiki yet', () => {
  test('are those after the nightly run’s last one, or after a given one', async () => {
    const dojo = await opened()
    for (const text of ['One.', 'Two.', 'Three.']) await dojo.do('builder', 'memorize', { text })
    const [one, two] = dojo.events('memory').map(({ id }) => id)
    const texts = async (query = '') => {
      const { body } = await dojo.request('GET', `/context/recent${query}`)
      return (body.events as { text: string }[]).map(({ text }) => text)
    }
    expect(await texts()).toEqual(['One.', 'Two.', 'Three.'])
    mkdirSync(join(dojo.dir, '.consolidator'))
    writeFileSync(join(dojo.dir, '.consolidator', 'cursor.json'), JSON.stringify({ lastEventId: one }))
    expect((await dojo.request('GET', '/context/recent')).body).toMatchObject({ cursor: { lastEventId: one } })
    expect(await texts()).toEqual(['Two.', 'Three.'])
    expect(await texts('?limit=1')).toEqual(['Three.'])
    expect(await texts(`?since=${two}`)).toEqual(['Three.'])
    expect((await dojo.request('GET', '/context/recent?limit=many')).status).toBe(400)
  })

  test('are fewer after it, and its report reaches the sensei', async () => {
    const dojo = await opened()
    const report = { pagesUpdated: 2, corrections: 1 }
    expect((await dojo.request('POST', '/context/consolidated', { body: report })).status).toBe(200)
    expect(dojo.events('wiki-consolidated')[0]?.data).toMatchObject(report)
    expect(await dojo.read('sensei')).toHaveLength(1)
  })
})

describe('triggers', () => {
  const FIELDS = { id: 'every morning', agent: 'builder', prompt: 'Look at the reports.', cron: '0 8 * * 1-5' }
  const PATH = '/triggers/every%20morning'

  test('are created, listed, fired, changed and removed', async () => {
    const dojo = await opened()
    const ask = (method: string, path: string, body?: unknown) => dojo.request(method, path, { as: 'sensei', body })
    expect(await ask('POST', '/triggers', FIELDS)).toMatchObject({ status: 200, body: { ...FIELDS, status: 'active' } })
    expect(dojo.events('trigger-created')[0]?.data).toMatchObject({ actor: 'sensei' })
    expect((await ask('GET', '/triggers')).body).toMatchObject({ triggers: [{ id: 'every morning' }] })
    await ask('POST', `${PATH}/fire`)
    expect(await dojo.read('builder')).toMatchObject([{ quote: 'Look at the reports.' }])
    expect((await ask('PATCH', PATH, { status: 'disabled' })).body).toMatchObject({ status: 'disabled' })
    expect((await ask('DELETE', PATH)).status).toBe(200)
    expect(await ask('GET', PATH)).toMatchObject({ status: 404, body: { refusal: 'unknown-trigger' } })
  })

  test('run from the moment they are created, without a restart', async () => {
    const dojo = await opened()
    const { cron, ...fields } = FIELDS
    // Its time is over, so it is due at once.
    const body = { ...fields, at: '2026-03-02T08:00:00Z' }
    expect((await dojo.request('POST', '/triggers', { as: 'sensei', body })).status).toBe(200)
    await until(() => dojo.events('trigger-fired')[0])
    expect(await dojo.read('builder')).toMatchObject([{ quote: 'Look at the reports.' }])
  })

  test('that are headless start their run, also when somebody fires them', async () => {
    const started: string[] = []
    const dojo = await openDojo({ ports: { runHeadless: async ({ id }) => void started.push(id) } })
    await dojo.request('POST', '/triggers', { body: { ...FIELDS, agent: 'librarian', kind: 'headless' } })
    expect(started).toEqual([])
    await dojo.request('POST', `${PATH}/fire`)
    expect(started).toEqual(['every morning'])
  })

  test('that can’t be are refused', async () => {
    const dojo = await opened()
    const create = (more: object) => dojo.request('POST', '/triggers', { as: 'sensei', body: { ...FIELDS, ...more } })
    await create({})
    expect(await create({})).toMatchObject({ status: 409, body: { refusal: 'duplicate-id' } })
    expect(await create({ id: 'b', cron: 'soon' })).toMatchObject({ status: 400, body: { refusal: 'invalid-cron' } })
    expect((await create({ id: 'b', when: 'soon' })).body.error).toStartWith('/triggers has no field `when`.')
    expect(dojo.events('trigger-created')).toHaveLength(1)
  })
})
