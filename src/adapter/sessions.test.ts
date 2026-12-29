/** Who is there: how a session gets in or is refused, what reaches it, and what is
 *  left after a restart. */

import { describe, expect, test } from 'bun:test'
import type { FrameOut } from '../domain/contracts/http.ts'
import type { AckData } from '../domain/contracts/vocabulary.ts'
import { type Dojo, HOUR, MINUTE, openDojo, type Session, until } from './fixture.ts'

const delivered = (session: Session) =>
  session.frames.filter((frame): frame is Extract<FrameOut, { type: 'deliver' }> => frame.type === 'deliver')
const ONE = '1 message pending. Read with the inbox tool; acking is what clears it.'

describe('a session that connects', () => {
  test('is let in, and the sensei hears of it', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.read('sensei')
    const builder = await dojo.connect('builder')
    expect(builder.frames).toEqual([{ type: 'registered', agent: 'builder' }])
    expect(await dojo.read('sensei')).toMatchObject([{ text: 'builder connected.' }])
    await builder.close()
    await until(() => dojo.events('disconnect')[0])
    expect(await dojo.read('sensei')).toMatchObject([{ text: 'builder disconnected.' }])
  })

  const old = 'This session runs an older Jean than the server. Close this session and start the agent again.'
  test.each([
    ['an old plugin', { version: undefined }, old],
    ['a second one with the same name', { agent: 'builder', sessionId: 'another' }, undefined],
    ['a second sensei', { role: 'sensei' }, undefined],
    ['a name that Jean uses itself', { agent: 'infra' }, undefined],
    ['a role that doesn’t exist', { role: 'boss' }, undefined],
    ['the role of another dojo', { role: 'peer' }, '`role` is sensei, worker or user.'],
    ['the role of the librarian', { role: 'librarian' }, '`role` is sensei, worker or user.'],
    ['no name', { agent: '' }, undefined],
  ])('is refused for %s, with the reason, and nothing is recorded', async (_, more, message) => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.connect('builder')
    const before = dojo.events().length
    const frame = { type: 'register', agent: 'late', role: 'worker', version: '9.9.9', sessionId: 'late-1', ...more }
    const session = await dojo.enter(frame)
    await session.closed
    expect(session.frames).toEqual([{ type: 'error', message: message ?? expect.stringMatching(/^[A-Z`].+\.$/) }])
    expect(dojo.events()).toHaveLength(before)
    // Whoever was there before is still there.
    const { agents } = (await dojo.request('GET', '/agents')).body as { agents: { name: string }[] }
    expect(agents.map(({ name }) => name)).toEqual(['sensei', 'builder'])
  })

  test('again after a lost connection takes its own place, and nobody hears of it', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const first = await dojo.connect('builder')
    await dojo.read('sensei')
    await dojo.do('builder', 'list_tasks')
    const second = await dojo.connect('builder')
    await first.closed
    // Its calls count from here.
    const { agents } = (await dojo.request('GET', '/agents')).body as { agents: { name: string }[] }
    expect(agents.find(({ name }) => name === 'builder')).not.toHaveProperty('lastCallAt')
    expect(await dojo.read('sensei')).toEqual([])
    expect(dojo.events('disconnect')).toEqual([])
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Still there?' })
    await dojo.pass(2 * MINUTE)
    expect((await until(() => delivered(second)[0])).text).toBe(ONE)
  })

  test('can only register over the WebSocket: anything else is refused, not lost', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const only = 'Only `register` goes over the WebSocket. Everything else goes over HTTP.'
    for (const frame of [{ type: 'reply', text: 'Hello.' }, 'no JSON']) {
      const session = await dojo.enter(frame)
      await session.closed
      expect(session.frames).toEqual([{ type: 'error', message: only }])
    }
    const chat = await dojo.connect('chat', 'user')
    chat.send({ type: 'reply', text: 'Hello.' })
    await chat.closed
    expect(chat.frames.at(-1)).toEqual({ type: 'error', message: only })
    expect(dojo.events('send')).toEqual([])
  })
})

describe('a connection that ends while the server is busy', () => {
  const frame = (agent: string) => JSON.stringify({ type: 'register', agent, role: 'worker', version: '9.9.9' })

  test.each([
    ['before it is let in', ['late'], 'at once'],
    ['after it asked for two names', ['late', 'later'], 'then'],
  ])('%s leaves nobody behind', async (_, names, when) => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const ws = new WebSocket(`ws://127.0.0.1:${dojo.server().port}/ws`)
    await new Promise((open) => ws.addEventListener('open', open))
    const gone = new Promise((closed) => ws.addEventListener('close', closed))
    const busy = Array.from({ length: 300 }, () => dojo.server().notify('sensei', 'Something happened.'))
    for (const name of names) ws.send(frame(name))
    if (when === 'at once') ws.close()
    await Promise.all(busy)
    if (when === 'then')
      await until(() => dojo.events('register').find(({ data }) => (data as { agent: string }).agent === 'late'))
    ws.close()
    await gone
    const connected = async () => {
      const { agents } = (await dojo.request('GET', '/agents')).body as { agents: { name: string }[] }
      return agents.map(({ name }) => name)
    }
    await until(async () => ((await connected()).length === 1 ? true : undefined))
    expect(await connected()).toEqual(['sensei'])
  })
})

describe('what reaches a session', () => {
  test('of an agent is the announcement, again and again until a call', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const builder = await dojo.connect('builder')
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Start with the form.' })
    await dojo.pass(3 * MINUTE)
    const heard = await until(() => (delivered(builder).length > 1 ? delivered(builder) : undefined))
    expect(heard[0]).toEqual({ type: 'deliver', from: 'infra', text: ONE })
    await dojo.read('builder')
    expect(dojo.events('ack').at(-1)?.data).toMatchObject({ cleared: [{ deliveredVia: 'wake' }] })
    const count = delivered(builder).length
    await dojo.pass(HOUR)
    expect(delivered(builder)).toHaveLength(count)
  })

  test('of an agent is nothing as long as it calls', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const builder = await dojo.connect('builder')
    await dojo.do('builder', 'list_tasks')
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Start with the form.' })
    for (let calls = 0; calls < 10; calls++) {
      await dojo.do('builder', 'list_tasks')
      dojo.later(MINUTE / 2)
      await dojo.server().tick()
    }
    expect(delivered(builder)).toEqual([])
    await dojo.pass(MINUTE)
    expect((await until(() => delivered(builder)[0])).text).toBe(ONE)
  })

  test('of an agent that didn’t take it is tried again, and counts only when it did', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const tried: string[] = []
    dojo.server().attachSurface({
      name: 'builder',
      role: 'worker',
      deliver: (frame) => tried.push((frame as { text: string }).text) > 1,
    })
    await until(() => dojo.events('register')[1])
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Start with the form.' })
    const announced = () => dojo.activity().filter((line) => line.kind === 'announced' && line.agent === 'builder')
    for (let minutes = 0; tried.length < 1 && minutes < 5; minutes++) await dojo.pass(MINUTE)
    expect(tried).toEqual([ONE])
    expect(announced()).toEqual([])
    await dojo.pass(10 * MINUTE)
    expect(tried.length).toBeGreaterThan(1)
    expect(announced()).toHaveLength(tried.length - 1)
  })

  test('of an agent comes at once if the human wrote', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const builder = await dojo.connect('builder')
    await dojo.connect('chat', 'user')
    await dojo.call('builder', 'list_tasks')
    await dojo.request('POST', '/send', { body: { from: 'chat', to: 'builder', text: 'Stop, please.' } })
    expect((await until(() => delivered(builder)[0])).text).toStartWith('1 message pending, from the human.')
  })

  test('of a chat is the message itself, and an agent’s call answers it over HTTP', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const phone = await dojo.connect('phone', 'user')
    await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    expect(await dojo.do('sensei', 'send', { to: 'phone', text: 'Which blue?', taskId: 1 })).toBe('Sent to phone.')
    expect(await until(() => delivered(phone)[0])).toEqual({
      type: 'deliver',
      from: 'sensei',
      text: 'Which blue?',
      taskId: 1,
    })
    await dojo.request('POST', '/send', { as: 'phone', body: { from: 'phone', to: 'sensei', text: 'The dark one.' } })
    // The human's come first.
    expect((await dojo.read('sensei'))[0]).toMatchObject({
      text: 'The human wrote, through phone. Answer there, with `send`.',
      quote: 'The dark one.',
    })
  })

  test('of a chat that is gone is nothing, and the sender learns it', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await (await dojo.connect('phone', 'user')).close()
    await until(() => dojo.events('disconnect')[0])
    expect(await dojo.call('sensei', 'send', { to: 'phone', text: 'It is done.' })).toMatchObject({
      status: 409,
      body: { error: "phone isn't connected, so nothing was sent.", refusal: 'not-connected' },
    })
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ agent: 'phone', delivered: false })
  })

  test('has files only if it shows them', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.connect('plain', 'user')
    const phone = await dojo.connect('phone', 'user', { takesFiles: true })
    const files = [`${dojo.dir}/history.jsonl`]
    expect((await dojo.call('sensei', 'send', { to: 'plain', text: 'Look.', files })).body).toMatchObject({
      error: "plain can't take files. Nothing was sent.",
      refusal: 'takes-no-files',
    })
    await dojo.do('sensei', 'send', { to: 'phone', text: 'Look.', files })
    expect(await until(() => delivered(phone)[0])).toMatchObject({ files })
  })
})

describe('the bridge and other dojos', () => {
  const seat = (more: object) => ({
    name: 'chat',
    role: 'user' as const,
    sessionId: 'bridge',
    deliver: () => true,
    ...more,
  })

  test('get in by the same rules, and hear at once if they don’t', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const { attachSurface } = dojo.server()
    attachSurface(seat({}))
    attachSurface(seat({}))
    for (const more of [{ sessionId: 'another' }, { name: 'infra' }, { name: 'late', role: 'sensei' }]) {
      expect(() => attachSurface(seat(more)), JSON.stringify(more)).toThrow()
    }
    const { agents } = (await dojo.request('GET', '/agents')).body as { agents: { name: string }[] }
    expect(agents.map(({ name }) => name)).toEqual(['sensei', 'chat'])
    expect(dojo.events('disconnect')).toEqual([])
  })

  test('hear it if the human writes and there is nobody to read it', async () => {
    const dojo = await openDojo()
    const shown: FrameOut[] = []
    dojo.server().attachSurface(seat({ deliver: (frame: FrameOut) => shown.push(frame) > 0 }))
    await dojo.server().postInbound('chat', 'Is anybody there?')
    expect(shown).toMatchObject([{ from: 'infra', text: expect.stringContaining('No sensei has ever connected') }])
  })
})

describe('a restart', () => {
  async function stopped(): Promise<Dojo> {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.connect('builder')
    await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    await dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Start tomorrow.' })
    return dojo
  }

  test('leaves the tasks and the mail as they were, and writes nothing by itself', async () => {
    const dojo = await stopped()
    const task = (await dojo.request('GET', '/tasks/1')).body
    const before = dojo.events()
    await dojo.restart()
    expect(dojo.events()).toEqual(before)
    expect((await dojo.request('GET', '/tasks/1')).body).toEqual(task)
    const builder = await dojo.connect('builder')
    await dojo.pass(2 * MINUTE)
    expect((await until(() => delivered(builder)[0])).text).toStartWith('2 messages pending.')
    expect(await dojo.read('builder')).toMatchObject([{ taskId: 1 }, { quote: 'Start tomorrow.' }])
    expect((await dojo.call('builder', 'inbox')).body).toEqual({ summary: [] })
  })

  test('doesn’t remember how a message had reached its reader', async () => {
    const dojo = await stopped()
    const full = async () => {
      const { messages } = (await dojo.call('builder', 'inbox', { view: 'full' })).body
      return (messages as { id: number; code: string }[]).map(({ id, code }) => ({ id, code }))
    }
    const messages = await full()
    await dojo.restart()
    await dojo.call('builder', 'ack', { messages })
    const { cleared } = dojo.events('ack').at(-1)?.data as AckData
    expect(cleared).toEqual(messages.map(({ id }) => ({ eventId: id })))
  })
})
