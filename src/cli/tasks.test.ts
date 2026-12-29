/** What the command line shows and changes of a dojo that is running: the real `jean`,
 *  as a process of its own, against a server in a folder of its own. */

import { describe, expect, test } from 'bun:test'
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type Dojo, openDojo, until } from '../adapter/fixture.ts'

const JEAN = resolve(import.meta.dir, 'jean.ts')
const plain = (text: string) => Bun.stripANSI(text).replaceAll('\r', '')
/** Nothing of this process's own environment reaches it. */
const envOf = (dojo: Dojo) => ({ PATH: process.env.PATH ?? '', HOME: dojo.root })

async function jean(dojo: Dojo, ...args: string[]) {
  const run = Bun.spawn(['bun', 'run', JEAN, ...args], {
    cwd: dojo.root,
    env: envOf(dojo),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err, code] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited])
  return { out: plain(out), err: plain(err), code }
}

/** In a terminal, where it can ask. */
function jeanAsks(dojo: Dojo, ...args: string[]) {
  let shown = ''
  const run = Bun.spawn(['bun', 'run', JEAN, ...args], {
    cwd: dojo.root,
    env: envOf(dojo),
    terminal: {
      cols: 200,
      rows: 50,
      data: (_, data) => {
        shown += plain(new TextDecoder().decode(data))
      },
    },
  })
  return {
    asked: () => until(() => (shown.includes('[y/N]') ? shown : undefined)),
    async answer(text: string) {
      run.terminal?.write(`${text}\r`)
      return { code: await run.exited, shown }
    },
  }
}

/** Task 1 is in progress at the builder, 2 waits, 3 is done, 4 has nobody. */
async function opened(): Promise<Dojo> {
  const dojo = await openDojo()
  await dojo.connect('sensei', 'sensei')
  await dojo.connect('builder')
  for (const [index, title] of ['Faster login page', 'Dark mode', 'New logo', 'Shorter texts'].entries()) {
    const taskId = index + 1
    await dojo.do('sensei', 'create_task', { title })
    if (taskId === 4) continue
    await dojo.do('sensei', 'assign_task', { taskId, owner: 'builder' })
    await dojo.do('sensei', 'set_task_status', { taskId, from: 'todo', to: 'in-progress' })
  }
  const waiting = { waitingFor: 'external', waitingUntil: '2099-03-02T08:00:00Z' }
  await dojo.do('sensei', 'set_task_status', { taskId: 2, from: 'in-progress', to: 'waiting', ...waiting })
  await dojo.do('sensei', 'set_task_status', { taskId: 3, from: 'in-progress', to: 'done' })
  return dojo
}

const statusOf = async (dojo: Dojo, taskId: number) =>
  (await dojo.request('GET', `/tasks/${taskId}`)).body.status as string

describe('jean board', () => {
  test('lists every task under its status, with its owner and the time it waits for', async () => {
    const dojo = await opened()
    const { out, code } = await jean(dojo, 'board')
    expect(code).toBe(0)
    const lines = out.split('\n').map((line) => line.trim())
    const at = (text: string) => lines.findIndex((line) => line.includes(text))
    const order = [
      'TODO',
      'Shorter texts',
      'IN-PROGRESS',
      'Faster login page',
      'WAITING',
      'Dark mode',
      'DONE',
      'New logo',
    ]
    expect(order.map(at)).toEqual(order.map(at).toSorted((a, b) => a - b))
    expect(order.map(at)).not.toContain(-1)
    expect(lines[at('Faster login page')]).toMatch(/^1 .*builder/)
    expect(lines[at('New logo')]).toContain('builder')
    expect(lines[at('Dark mode')]).toContain('2099-03-02')
    expect(lines[at('Shorter texts')]).not.toContain('builder')
  })
})

describe('jean task log', () => {
  test('shows in order what happened to a task, without the comments', async () => {
    const dojo = await opened()
    await dojo.do('builder', 'comment', { taskId: 1, text: 'Half of it is there.' })
    await dojo.do('builder', 'send', { taskId: 1, text: 'Which blue?' })
    await dojo.do('builder', 'hand_back', { taskId: 1, note: 'It is done.' })
    const { out, code } = await jean(dojo, 'task', 'log', '1')
    expect(code).toBe(0)
    const at = ['Faster login page', 'task-handed', 'in-progress', 'Which blue?', 'It is done.'].map((text) =>
      out.indexOf(text),
    )
    expect(at).not.toContain(-1)
    expect(at).toEqual(at.toSorted((a, b) => a - b))
    expect(out).not.toContain('Half of it is there.')
    expect(out).not.toContain('comment')
    expect((await jean(dojo, 'task', 'log', '001')).out).toBe(out)
  })

  test('shows only who wrote an old message, which doesn’t say to whom', async () => {
    const dojo = await opened()
    await dojo.stop()
    const { id = 0, ts } = dojo.events().at(-1) ?? {}
    const old = { id: id + 1, ts, type: 'reply', stream: 'task-001', data: { agent: 'builder', text: 'The red one?' } }
    appendFileSync(join(dojo.dir, 'history.jsonl'), `${JSON.stringify(old)}\n`)
    await dojo.restart()
    expect((await jean(dojo, 'task', 'log', '1')).out).toContain('builder: The red one?')
  })
})

describe('jean task set', () => {
  test('asks first, with how the task stands, and does it for a yes', async () => {
    const dojo = await opened()
    const run = jeanAsks(dojo, 'task', 'set', '3', 'in-progress')
    const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    expect((await run.asked()).trim()).toBe(
      `Task 3 "New logo" is done since ${day}, and builder owns it.\nSet it to in progress? [y/N]`,
    )
    expect(await statusOf(dojo, 3)).toBe('done')
    const { code, shown } = await run.answer('y')
    expect(shown).toContain('Task 3 went from done to in progress: "New logo". builder owns it.')
    expect(code).toBe(0)
    expect(dojo.events('task-status').at(-1)?.data).toMatchObject({ to: 'in-progress', actor: 'cli' })
  })

  test('does nothing for anything but a yes', async () => {
    const dojo = await opened()
    for (const answer of ['', 'n']) {
      const run = jeanAsks(dojo, 'task', 'set', '3', 'in-progress')
      await run.asked()
      await run.answer(answer)
      expect(await statusOf(dojo, 3), answer).toBe('done')
    }
  })

  test('doesn’t ask about what can’t be', async () => {
    const { code, shown } = await jeanAsks(await opened(), 'task', 'set', '3', 'finished').answer('')
    expect(shown).toContain('`to` is todo, in-progress, waiting, done or cancelled.')
    expect(shown).not.toContain('[y/N]')
    expect(code).toBe(1)
  })

  test('does nothing if the task has changed while it asked', async () => {
    const dojo = await opened()
    const run = jeanAsks(dojo, 'task', 'set', '1', 'done')
    await run.asked()
    await dojo.do('sensei', 'set_task_status', { taskId: 1, from: 'in-progress', to: 'todo' })
    const { code, shown } = await run.answer('y')
    expect(shown).toContain("Task 1 isn't in progress. It is in todo")
    expect(code).toBe(1)
    expect(await statusOf(dojo, 1)).toBe('todo')
  })

  test('in a script takes the status it is in now from `--from`', async () => {
    const dojo = await opened()
    const without = await jean(dojo, 'task', 'set', '1', 'done')
    expect(without.code).toBe(1)
    expect(without.err).toContain('--from')
    expect(await statusOf(dojo, 1)).toBe('in-progress')

    const until = '2099-01-15T09:00:00+01:00'
    const why = ['--on', 'external', '--note', 'The new certificate.', '--until', until]
    const { out, code } = await jean(dojo, 'task', 'set', '1', 'waiting', '--from', 'in-progress', ...why)
    expect(out.trim()).toStartWith('Task 1 went from in progress to waiting for something outside')
    expect(code).toBe(0)
    expect((await dojo.request('GET', '/tasks/1')).body).toMatchObject({
      status: 'waiting',
      waitingFor: 'external',
      waitingNote: 'The new certificate.',
      waitingUntil: '2099-01-15T08:00:00.000Z',
    })
  })

  test('is the only way to change one here: there is no undo', async () => {
    const dojo = await opened()
    expect((await jean(dojo, 'task', 'undo', '3')).code).toBe(1)
    expect(await statusOf(dojo, 3)).toBe('done')
  })
})

describe('jean send', () => {
  test('puts a message into the mailbox, from the command line', async () => {
    const dojo = await opened()
    await dojo.read('builder')
    const { out, code } = await jean(dojo, 'send', 'builder', 'Look at the logs.')
    expect([out.trim(), code]).toEqual(['Sent to builder.', 0])
    expect(await dojo.read('builder')).toMatchObject([
      { text: 'Someone on the command line wrote.', quote: 'Look at the logs.' },
    ])
  })
})

test('jean context recent shows the memories that no page has yet', async () => {
  const dojo = await opened()
  await dojo.do('builder', 'memorize', { text: 'The logo is an SVG.', taskId: 3 })
  const { out, code } = await jean(dojo, 'context', 'recent')
  expect(code).toBe(0)
  expect(out).toMatch(/builder.*task-3/)
  expect(out).toContain('The logo is an SVG.')
})

test('jean trigger adds, lists and removes one', async () => {
  const dojo = await opened()
  const what = ['--id', 'morning', '--agent', 'builder', '--prompt', 'Read the logs.', '--cron', '0 9 * * *']
  expect((await jean(dojo, 'trigger', 'add', ...what)).code).toBe(0)
  expect((await jean(dojo, 'trigger', 'list')).out).toMatch(/morning/)
  expect((await jean(dojo, 'trigger', 'remove', 'morning')).code).toBe(0)
  expect((await jean(dojo, 'trigger', 'list')).out).not.toContain('morning')
  const { err, code } = await jean(dojo, 'trigger', 'remove', 'morning')
  expect(err).toContain('morning')
  expect(code).toBe(1)
})

describe('jean status', () => {
  test('says who is connected and what happened last', async () => {
    const dojo = await opened()
    const { out, code } = await jean(dojo, 'status')
    expect(code).toBe(0)
    expect(out).toContain('sensei, builder')
    expect(out).toContain('task-status')
  })
})

test.each([
  [['task', 'log', '7'], 'There is no task 7.'],
  [['task', 'log', 'seven'], '`taskId` is a whole number.'],
  [['task', 'set', '7', 'done', '--from', 'todo'], 'There is no task 7.'],
  [['task', 'set', '1', 'finished', '--from', 'in-progress'], '`to` is todo, in-progress, waiting, done or cancelled.'],
  [['send', 'bulider', 'Hm.'], 'No agent called bulider has ever connected.'],
  [['permissions', 'bulider'], 'No agent called bulider has ever connected.'],
])('jean %j says why not, and a script notices it', async (args, reason) => {
  const { err, code } = await jean(await opened(), ...args)
  expect(err).toContain(reason)
  expect(code).toBe(1)
})
