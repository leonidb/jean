/** The plugin as an agent has it: the real one, as a process of its own, against a
 *  server in a folder of its own. What a tool does and says is held elsewhere. */

import { afterEach, describe, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { MINUTE, openDojo, until } from '../adapter/fixture.ts'
import { commands } from '../domain/commands/index.ts'

const PLUGIN = resolve(import.meta.dir, 'server.ts')
type Shown = { text: string; isError: boolean }

const clients: Client[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
})

/** Nothing of this process's own environment reaches it, since an agent that runs
 *  these tests has `JEAN_DOJO` set to the dojo it works in. */
async function start(root: string, env: Record<string, string>) {
  const client = new Client({ name: 'test', version: '0' })
  const heard: { content: string; meta: Record<string, string> }[] = []
  client.fallbackNotificationHandler = async ({ method, params }) => {
    if (method === 'notifications/claude/channel') heard.push(params as (typeof heard)[number])
  }
  const PATH = process.env.PATH ?? ''
  const transport = new StdioClientTransport({
    command: 'bun',
    args: ['run', PLUGIN],
    cwd: root,
    env: { PATH, JEAN_DOJO: root, ...env },
    stderr: 'ignore',
  })
  await client.connect(transport)
  clients.push(client)
  return {
    client,
    heard,
    async use(name: string, fields: Record<string, unknown> = {}): Promise<Shown> {
      const { content, isError } = await client.callTool({ name, arguments: fields })
      return { text: (content as { text: string }[]).map(({ text }) => text).join('\n'), isError: isError === true }
    },
  }
}

/** What was read, without the inbox line under it. */
const jsonOf = (text: string) => JSON.parse(text.split('\n\n[inbox]')[0] ?? '')

/** The sensei over HTTP, the builder with its plugin, and task 1 in progress there. */
async function opened() {
  const dojo = await openDojo()
  await dojo.connect('sensei', 'sensei')
  const builder = await start(dojo.root, { JEAN_AGENT: 'builder', JEAN_ROLE: 'worker' })
  await until(() => dojo.events('register')[1])
  await dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  await dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
  await dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
  await dojo.read('builder')
  return { dojo, builder }
}

describe('before the first call', () => {
  test.each(['worker', 'sensei'] as const)('a %s has its tools, and knows who it is', async (role) => {
    const dojo = await openDojo()
    const { client } = await start(dojo.root, { JEAN_AGENT: 'kim', JEAN_ROLE: role })
    expect((await client.listTools()).tools as unknown).toEqual(commands.toolsFor(role))
    const said = client.getInstructions() ?? ''
    expect(said).toContain('agent "kim"')
    expect(said).toContain(`load the skills jean-${role} and context, and follow them.`)
    expect(said).toContain('Neither reading nor answering is acking')
    expect(said.includes("The sensei doesn't see your session.")).toBe(role === 'worker')
  })
})

describe('a call', () => {
  test('goes to the server as it is, and shows its text or what was read', async () => {
    const { dojo, builder } = await opened()
    const text = async (name: string, fields?: Record<string, unknown>) => {
      const shown = await builder.use(name, fields)
      expect(shown.isError, shown.text).toBe(false)
      return shown.text
    }
    expect(await text('comment', { taskId: 1, text: 'Half of it is there.' })).toBe(
      'Recorded on task 1. It goes to the sensei.',
    )
    expect(await text('memorize', { text: 'Pages load slowly at night.', taskId: 1 })).toBe('Memorized, from task 1.')
    expect(await text('list_tasks', { status: 'in-progress', owner: 'builder' })).toStartWith('1 "Faster login page"')
    expect(JSON.parse(await text('get_task', { taskId: 1, messages: true }))).toMatchObject({ id: 1, messages: [] })
    expect(JSON.parse(await text('search', { query: 'slowly & night?', limit: 1 }))).toMatchObject({
      results: [{ source: 'memory', taskId: 1 }],
    })
    await dojo.do('sensei', 'send', { to: 'builder', text: 'One.' })
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Two.' })
    const mail = async (fields: object) => {
      return jsonOf(await text('inbox', { ...fields }))
    }
    const { summary } = await mail({})
    const ids = summary.map(({ id }: { id: number }) => id)
    const { messages } = await mail({ view: 'full', ids })
    expect(messages).toMatchObject([{ quote: 'One.' }, { quote: 'Two.' }])
    const pairs = messages.map(({ id, code }: { id: number; code: string }) => ({ id, code }))
    expect(JSON.parse(await text('ack', { messages: pairs }))).toEqual({ cleared: 2, remaining: 0 })
    expect(await text('hand_back', { taskId: 1, note: 'It is done.' })).toStartWith('Task 1 is with the sensei')
    expect(await text('send', { text: 'What is next?' })).toBe('Sent to the sensei.')
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ from: 'builder', text: 'What is next?' })
  })

  test('that is refused shows the reason, as an error', async () => {
    const { builder } = await opened()
    const refused = async (name: string, fields?: object) => {
      const { text, isError } = await builder.use(name, { ...fields })
      expect(isError, text).toBe(true)
      return text
    }
    expect(await refused('comment', { taskId: 7, text: 'Hm.' })).toBe('There is no task 7.')
    expect(await refused('get_task')).toBe('get_task needs `taskId`.')
    expect(await refused('search', { q: 'login' })).toBe('search has no field `q`. Its fields: query, limit.')
    expect(await refused('comment', { taskId: '1', text: 'Hm.' })).toBe('`taskId` is a whole number.')
    // Not in its list, but nothing keeps a session from trying.
    expect(await refused('infra', { method: 'GET', path: '/agents' })).toBe(
      'Only the sensei can use `infra`. Ask the sensei with `send`.',
    )
  })

  test('is the agent’s, whatever letters its name has', async () => {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    const { use } = await start(dojo.root, { JEAN_AGENT: 'Zoë 🌱', JEAN_ROLE: 'worker' })
    await until(() => dojo.events('register')[1])
    expect((await use('send', { text: 'Hello.' })).text).toBe('Sent to the sensei.')
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ from: 'Zoë 🌱' })
  })

  test('ends with the inbox line, whatever became of it', async () => {
    const { dojo, builder } = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    const line =
      '\n\n[inbox] 1 message pending. Read it with the inbox tool when you finish the current step; acking is what clears it.'
    expect((await builder.use('comment', { taskId: 1, text: 'Yes.' })).text).toBe(
      `Recorded on task 1. It goes to the sensei.${line}`,
    )
    expect((await builder.use('comment', { taskId: 7, text: 'Yes.' })).text).toBe(`There is no task 7.${line}`)
  })

  test('of the sensei’s to any address, where a long answer is cut and says so', async () => {
    const dojo = await openDojo()
    const { use } = await start(dojo.root, { JEAN_AGENT: 'sensei', JEAN_ROLE: 'sensei' })
    await until(() => dojo.events('register')[0])
    const trigger = { id: 'morning', agent: 'sensei', prompt: 'Look at the reports.', cron: '0 8 * * 1-5' }
    expect((await use('infra', { method: 'POST', path: '/triggers', body: trigger })).isError).toBe(false)
    expect(jsonOf((await use('infra', { method: 'GET', path: '/triggers' })).text)).toMatchObject({
      triggers: [{ id: 'morning' }],
    })
    expect(await use('infra', { method: 'GET', path: '@example.com/agents' })).toEqual({
      text: '`path` starts with "/", such as "/agents".',
      isError: true,
    })
    await use('create_task', { title: 'Dark mode', description: 'a'.repeat(60_000) })
    const [cut = ''] = (await use('infra', { method: 'GET', path: '/board' })).text.split('\n\n[inbox]')
    expect(cut).toMatch(/\n\n\[truncated: 1\d{4} more characters\]$/)
    expect(cut.indexOf('\n\n[truncated')).toBe(48_000)
    // Only there: a task comes whole.
    expect(jsonOf((await use('get_task', { taskId: 1 })).text).description).toHaveLength(60_000)
  })

  test('without a server says that nothing was done', async () => {
    const { dojo, builder } = await opened()
    await dojo.stop()
    expect(await builder.use('comment', { taskId: 1, text: 'Hm.' })).toEqual({
      text: "Jean isn't running for this dojo, so nothing was done. `jean infra start` starts it.",
      isError: true,
    })
    // Its server was killed, and what says where it runs is still there.
    await Bun.write(join(dojo.dir, 'infra.port'), '1')
    const { text, isError } = await builder.use('comment', { taskId: 1, text: 'Hm.' })
    expect(isError).toBe(true)
    expect(text).toMatch(/^Jean didn't answer: .+\. Look whether it was done before you try again\.$/)
  })
})

describe('the session', () => {
  test('hears its announcements', async () => {
    const { dojo, builder } = await opened()
    await dojo.do('sensei', 'send', { to: 'builder', text: 'Are you there?' })
    await dojo.pass(2 * MINUTE)
    expect(await until(() => builder.heard[0])).toEqual({
      content: '1 message pending. Read with the inbox tool; acking is what clears it.',
      meta: { from: 'infra', agent: 'builder', ts: expect.stringMatching(/Z$/) },
    })
  })

  test('that starts before the server comes in once it runs', async () => {
    const dojo = await openDojo()
    await dojo.stop()
    const { use } = await start(dojo.root, { JEAN_AGENT: 'builder', JEAN_ROLE: 'worker' })
    expect((await use('list_tasks')).isError).toBe(true)
    await dojo.restart()
    expect((await until(() => dojo.events('register')[0])).data).toMatchObject({ agent: 'builder' })
  }, 10_000)

  test('comes back by itself after the server was gone, as the same one', async () => {
    const { dojo } = await opened()
    await dojo.restart()
    await until(() => dojo.events('register')[2])
    const [, before, after] = dojo.events('register').map(({ data }) => data as { sessionId?: string })
    expect(after).toEqual(before as object)
  }, 10_000)

  test('that was refused says why with every call, and does nothing', async () => {
    const { dojo, builder } = await opened()
    const second = await start(dojo.root, { JEAN_AGENT: 'builder', JEAN_ROLE: 'worker' })
    const refused = await until(async () => {
      const shown = await second.use('list_tasks')
      return shown.isError ? shown : undefined
    })
    expect(refused.text).toMatch(/builder/)
    const before = dojo.events().length
    expect(await second.use('comment', { taskId: 1, text: 'Hm.' })).toEqual(refused)
    expect(dojo.events()).toHaveLength(before)
    // Not even once the name is free.
    await builder.client.close()
    await until(() => dojo.events('disconnect')[0])
    await Bun.sleep(2_500)
    expect(dojo.events('register')).toHaveLength(2)
  }, 10_000)

  test('that isn’t an agent’s has no tools and no instructions, even in an agent’s folder', async () => {
    const dojo = await openDojo()
    await Bun.write(join(dojo.root, '.jean-agent.json'), JSON.stringify({ name: 'builder', role: 'worker' }))
    const { client } = await start(dojo.root, {})
    expect((await client.listTools()).tools).toEqual([])
    expect(client.getInstructions()).toBeUndefined()
  })
})
