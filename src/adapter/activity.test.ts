/** `activity.jsonl`: together with the log it says what every agent received. */

import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pkg from '../../package.json' with { type: 'json' }
import type { ActivityLine, AnsweredLine } from '../domain/contracts/activity.ts'
import type { ToolName } from '../domain/contracts/commands.ts'
import type { Call, CoreState } from '../domain/contracts/core.ts'
import { type StoredEvent, taskIdFromStream } from '../domain/contracts/vocabulary.ts'
import { core } from '../domain/core/index.ts'
import { mailbox } from '../domain/mailbox/index.ts'
import { messages } from '../domain/messages/index.ts'
import { type Dojo, type Got, MINUTE, openDojo, type Session, until } from './fixture.ts'

const CONFIG = {
  notifier: { nudgeIntervalMs: MINUTE, backoffMs: [2 * MINUTE] },
  supervisor: {
    dailyReminderMs: 24 * 60 * MINUTE,
    stuckAfterMs: 30 * MINUTE,
    probeTimeoutMs: 5 * MINUTE,
    senseiReminderMs: 10 * MINUTE,
    idlePingAfterMs: 24 * 60 * MINUTE,
  },
}
const answers = (dojo: Dojo) => dojo.activity().filter((line): line is AnsweredLine => line.kind === 'answered')

describe('the two files together', () => {
  /** What a call that wrote something was asked, by what it wrote. */
  function askedBy(tool: ToolName, wrote: readonly StoredEvent[]): Record<string, unknown> {
    const last = wrote.at(-1) as StoredEvent
    const { agent, owner, note, actor, actorRole, role, subscriber, files, attachments, delivered, queued, ...data } =
      last.data as Record<string, unknown>
    const taskId = taskIdFromStream(last.stream)
    if (tool === 'create_task') return { title: data.title }
    if (tool === 'assign_task') return { taskId, owner: agent ?? null }
    if (tool === 'hand_back') return { taskId, note }
    if (tool === 'send') return { ...(role !== 'worker' && { to: agent }), text: data.text, ...(taskId && { taskId }) }
    if (tool === 'comment') return { taskId, text: data.text }
    return { taskId, ...data }
  }

  function toolOf(address: string): { tool: ToolName; fields: Record<string, string>; asText: boolean } {
    const [method, path = ''] = address.split(' ')
    const url = new URL(path, 'http://dojo')
    const fields = Object.fromEntries(url.searchParams)
    if (method === 'POST') return { tool: url.pathname.split('/').at(-1) as ToolName, fields, asText: false }
    const task = /^\/tasks\/(.+)$/.exec(url.pathname)?.[1]
    if (task !== undefined) return { tool: 'get_task', fields: { taskId: task, ...fields }, asText: true }
    return { tool: url.pathname === '/tasks' ? 'list_tasks' : 'inbox', fields, asText: true }
  }

  /** The day again, from nothing but the events and the lines. */
  function retold(events: readonly StoredEvent[], lines: readonly ActivityLine[]) {
    const heard: Record<string, string[]> = {}
    const got: Record<string, Pick<Got, 'status' | 'body' | 'inboxLine'>[]> = {}
    const at = (after: number): CoreState =>
      events.filter(({ id }) => id <= after).reduce(core.fold, core.initial(CONFIG, Date.parse(lines[0]?.time ?? '')))
    let past = 0
    for (const line of lines) {
      expect(line.after).toBeGreaterThanOrEqual(past)
      past = line.after
      if (line.kind === 'started') continue
      const state = at(line.after)
      const { agent } = line
      if (line.kind === 'announced') {
        const humans = events.filter(({ data }) => (data as { from?: string }).from === 'chat').map(({ id }) => id)
        const hasBlocking = line.ids.some((id) => humans.includes(id))
        heard[agent] ??= []
        heard[agent].push(messages.announcementFor({ pendingCount: line.ids.length, hasBlocking }))
        continue
      }
      const wrote = events.filter(({ id }) => line.wrote?.includes(id))
      const { tool, fields, asText } = toolOf(line.call)
      const call = {
        tool,
        caller: agent,
        given: wrote.length > 0 && tool !== 'ack' ? askedBy(tool, wrote) : (line.fields ?? fields),
        ...(asText && { asText }),
      } as Call
      const outside = { now: Date.parse(line.time), isFile: () => true, takesFiles: () => false, log: events }
      const body = (() => {
        if (line.error !== undefined) return { error: line.error }
        if (tool === 'ack') {
          const cleared = (wrote[0]?.data as { cleared: unknown[] }).cleared.length
          return { cleared, remaining: mailbox.mailboxOf(core.partsOf(state).mailbox, agent).length }
        }
        const done = core.run(wrote[0] ? at(wrote[0].id - 1) : state, call, outside)
        const { answer } = 'handOver' in done ? done.tried(true) : done
        return answer.ok ? { ...answer.data, ...(answer.text !== undefined && { text: answer.text }) } : answer
      })()
      const inboxLine = core.answered(state, agent).inboxLine ?? null
      got[agent] ??= []
      got[agent].push({ status: line.result, body: JSON.parse(JSON.stringify(body)), inboxLine })
    }
    return { heard, got }
  }

  test('retell a day: every answer, every inbox line and every announcement', async () => {
    const dojo = await openDojo()
    const got: Record<string, Got[]> = {}
    const heard: Record<string, string[]> = {}
    let sessions: Record<string, Session> = {}
    const enter = async () => {
      sessions = { sensei: await dojo.connect('sensei', 'sensei'), builder: await dojo.connect('builder') }
      sessions.architect = await dojo.connect('architect')
      sessions.chat = await dojo.connect('chat', 'user')
    }
    /** A frame can still be on its way. */
    const leave = async () => {
      for (const agent of ['sensei', 'builder', 'architect']) {
        const before = heard[agent] ?? []
        const sent = dojo.activity().filter((line) => line.kind === 'announced' && line.agent === agent).length
        heard[agent] = await until(() => {
          const frames = sessions[agent]?.frames ?? []
          const all = [...before, ...frames.flatMap((frame) => (frame.type === 'deliver' ? [frame.text] : []))]
          return all.length < sent ? undefined : all
        })
      }
    }
    const call = async (agent: string, tool: ToolName, fields: Record<string, unknown> = {}) => {
      const answer = await dojo.call(agent, tool, fields)
      const { refusal, ...body } = answer.body
      got[agent] ??= []
      got[agent].push({ ...answer, body })
      return answer
    }
    const read = async (agent: string) => {
      const { body } = await call(agent, 'inbox', { view: 'full' })
      const pairs = (body.messages as { id: number; code: string }[]).map(({ id, code }) => ({ id, code }))
      if (pairs.length > 0) await call(agent, 'ack', { messages: pairs })
    }

    await enter()
    await read('sensei')
    await Promise.all(['Faster login page', 'Dark mode'].map((title) => call('sensei', 'create_task', { title })))
    await call('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    await call('sensei', 'assign_task', { taskId: 1, owner: 'builder' })
    await call('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'in-progress' })
    await dojo.pass(3 * MINUTE)
    // Several at once, and the human in between.
    await Promise.all([
      read('builder').then(() => call('builder', 'get_task', { taskId: 1 })),
      call('architect', 'list_tasks', { status: 'todo' }),
      call('architect', 'comment', { taskId: 21, text: 'Nobody should find this sentence.' }),
      call('sensei', 'send', { to: 'architect', text: 'Have a look at task 1.', taskId: 1 }),
      dojo.request('POST', '/send', { body: { from: 'chat', to: 'sensei', text: 'How far is it?' } }),
    ])
    await call('sensei', 'send', { to: 'chat', text: 'Half of it.' })
    await call('builder', 'comment', { taskId: 1, text: 'The form is quick now.' })
    await dojo.pass(35 * MINUTE)
    await leave()
    await dojo.restart()
    await enter()
    await dojo.pass(2 * MINUTE)
    await call('sensei', 'inbox')
    await Promise.all([read('sensei'), read('builder'), read('architect')])
    await call('builder', 'hand_back', { taskId: 1, note: 'It can be closed.' })
    await call('sensei', 'set_task_status', { taskId: 1, from: 'todo', to: 'done' })
    await call('sensei', 'set_task_status', { taskId: 1, from: 'in-progress', to: 'done' })
    await dojo.pass(5 * MINUTE)
    await leave()
    await dojo.stop()

    const again = retold(dojo.events(), dojo.activity())
    expect(again.got).toEqual(got)
    for (const agent of Object.keys(heard)) expect(again.heard[agent] ?? [], agent).toEqual(heard[agent] ?? [])
    const file = readFileSync(join(dojo.dir, 'activity.jsonl'), 'utf8')
    for (const text of ['Nobody should find', 'The form is quick', 'How far is it', 'It can be closed']) {
      expect(file).not.toContain(text)
    }
  }, 20_000)
})

describe('a line', () => {
  async function opened(): Promise<Dojo> {
    const dojo = await openDojo()
    await dojo.connect('sensei', 'sensei')
    await dojo.connect('builder')
    await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    return dojo
  }

  test('for a start has the version, and one for a call says what it wrote', async () => {
    const dojo = await opened()
    expect(dojo.activity()[0]).toMatchObject({ kind: 'started', after: 0, version: pkg.version })
    await dojo.do('builder', 'comment', { taskId: 1, text: 'It needs its own colors.' })
    const id = dojo.events('task-comment')[0]?.id
    expect(await until(() => answers(dojo).find(({ call }) => call.endsWith('/comment')))).toMatchObject({
      agent: 'builder',
      after: id,
      call: 'POST /commands/comment',
      result: 200,
      wrote: [id],
    } as never)
  })

  test('for a call that wrote nothing has its fields, but nothing that somebody wrote', async () => {
    const dojo = await opened()
    await dojo.call('sensei', 'set_task_status', {
      taskId: 1,
      from: 'in-progress',
      to: 'waiting',
      waitingFor: 'human',
      waitingNote: 'Secret.',
    })
    const line = await until(() => answers(dojo).find(({ call }) => call.endsWith('/set_task_status')))
    expect(line.fields).toEqual({ taskId: 1, from: 'in-progress', to: 'waiting', waitingFor: 'human' })
    expect(line).toMatchObject({ result: 409, error: expect.stringContaining("Task 1 isn't in progress.") })
    expect(line).not.toHaveProperty('wrote')
    // A field that doesn't exist can hold what somebody wrote, too.
    await dojo.call('builder', 'comment', { taskId: 1, txet: 'Secret.' })
    expect((await until(() => answers(dojo).find(({ result }) => result === 400))).fields).toEqual({ taskId: 1 })
  })

  test('is there for any address, but only for a call with the name of an agent', async () => {
    const dojo = await opened()
    await dojo.request('GET', '/nothing?x=1', { as: 'builder' })
    await dojo.request('GET', '/agents')
    await dojo.request('GET', '/agents', { as: 'nobody' })
    expect(await until(() => answers(dojo).find(({ result }) => result === 404))).toMatchObject({
      agent: 'builder',
      call: 'GET /nothing?x=1',
      error: 'There is no GET /nothing.',
    })
    expect(answers(dojo).filter(({ call }) => call === 'GET /agents')).toEqual([])
  })

  test('names a message that couldn’t be told in full, and why', async () => {
    const dojo = await opened()
    const event = await dojo.server().recordEvent('trigger-fired', 'triggers', { kind: 'agent', agent: 'builder' })
    await dojo.call('builder', 'inbox', { view: 'full' })
    const line = await until(() => answers(dojo).find(({ untold }) => untold !== undefined))
    expect(line.ids).toContain(event.id)
    expect(line.untold).toEqual([{ id: event.id, why: expect.any(String) } as never])
  })

  test.each([
    ['the next one', ['GET /inbox']],
    ['the stop', []],
  ])('that can’t be written waits for %s, and Jean says so once', async (_, later) => {
    const dojo = await opened()
    await until(() => (answers(dojo).length > 0 ? true : undefined))
    const path = join(dojo.dir, 'activity.jsonl')
    const kept = readFileSync(path, 'utf8')
    rmSync(path)
    mkdirSync(path)
    expect((await dojo.call('builder', 'get_task', { taskId: 1 })).status).toBe(200)
    expect((await dojo.call('builder', 'list_tasks')).status).toBe(200)
    await until(() => dojo.said.find((line) => line.includes('activity.jsonl')))
    rmSync(path, { recursive: true })
    writeFileSync(path, kept)
    if (later.length > 0) await dojo.call('builder', 'inbox')
    await dojo.stop()
    expect(
      answers(dojo)
        .filter(({ agent }) => agent === 'builder')
        .map(({ call }) => call),
    ).toEqual(['GET /tasks/1', 'GET /tasks', ...later])
    expect(dojo.said.filter((line) => line.includes('activity.jsonl'))).toHaveLength(1)
  })
})
