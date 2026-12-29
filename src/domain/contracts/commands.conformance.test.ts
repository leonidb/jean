/** Commands conformance: the tools and their words, what a wrong call gets, what
 *  every answer says, and how a long one is cut. All names and tasks are made up. */

import { describe, expect, test } from 'bun:test'
import { commands } from '../commands/index.ts'
import {
  ANSWER_LIMIT,
  type AnswerFacts,
  type Checked,
  type Results,
  type SendFacts,
  type ToolName,
} from './commands.ts'
import type { SearchHit } from './knowledge.ts'
import type { SummaryLine } from './mailbox.ts'
import type { Message } from './messages.ts'
import type { Task, TaskEvent } from './tasks.ts'
import type { AgentName, AgentRole } from './vocabulary.ts'

const SENSEI = 'sensei-one'
const BUILDER = 'builder'
const ARCHITECT = 'architect'
const NOW = Date.parse('2026-03-04T12:00:00.000Z')
const UNTIL = '2026-03-09T08:00:00.000Z'

const task = (over: Partial<Task> = {}): Task => ({
  id: 12,
  title: 'Faster login page',
  description: 'It should open in half a second.',
  status: 'in-progress',
  owner: BUILDER,
  previousOwners: [],
  createdAt: '2026-03-01T08:00:00.000Z',
  statusSince: '2026-03-03T09:00:00.000Z',
  lastEventAt: '2026-03-04T10:00:00.000Z',
  ...over,
})
const T = '"Faster login page"'

describe('the tools', () => {
  /** The descriptions as they stand in the contract: "send, worker.text" → words. */
  async function written(): Promise<Map<string, string>> {
    const source = await Bun.file(`${import.meta.dir}/commands.ts`).text()
    const entry = /^ \*( {3}| {5})(the sensei|\w+)(, \w+)? +"((?:[^\n]|\n \* {8,})*?\.)"(?=\n| In each)/gm
    const words = new Map<string, string>()
    let tool = ''
    for (const [, indent, name, who = '', text] of source.matchAll(entry)) {
      const called = name === 'the sensei' ? 'infra' : `${name}${who}`
      const key = indent?.length === 3 ? called : `${tool}.${called}`
      if (indent?.length === 3) tool = called
      words.set(key, (text as string).replace(/\n \* +/g, ' '))
    }
    return words
  }

  const namesOf = (role: 'sensei' | 'worker') => commands.toolsFor(role).map(({ name }) => name as string)
  const both = ['comment', 'send', 'get_task', 'list_tasks', 'search', 'inbox', 'ack', 'memorize']

  test('each role has its own, 16 in all', () => {
    const changes = [
      'create_task',
      'assign_task',
      'set_task_status',
      'update_task',
      'subscribe_agent',
      'unsubscribe_agent',
    ]
    expect(namesOf('worker').sort()).toEqual([...both, 'hand_back'].sort())
    expect(namesOf('sensei').sort()).toEqual([...both, ...changes, 'infra'].sort())
  })

  test('every tool and every field has the words of the contract', async () => {
    const words = await written()
    for (const role of ['sensei', 'worker'] as const) {
      for (const { name, description, inputSchema } of commands.toolsFor(role)) {
        const wordsOf = (field = '') =>
          [`${name}, ${role}`, `${name}, worker`, name].map((tool) => words.get(tool + field)).find(Boolean) as string
        expect(description, name).toBe(wordsOf())
        for (const [field, { description }] of Object.entries(inputSchema.properties)) {
          expect(description, `${name}.${field}`).toBe(wordsOf(`.${field}`))
        }
      }
    }
  })

  test('the schema has the types of the fields, and takes no others', () => {
    const schemaOf = (name: ToolName, role: 'sensei' | 'worker' = 'sensei') =>
      commands.toolsFor(role).find((tool) => tool.name === name)?.inputSchema
    for (const tool of commands.toolsFor('sensei')) expect(tool.inputSchema.additionalProperties).toBe(false)
    expect(schemaOf('set_task_status')).toMatchObject({
      type: 'object',
      required: ['taskId', 'from', 'to'],
      properties: {
        taskId: { type: 'integer' },
        to: { enum: ['todo', 'in-progress', 'waiting', 'done', 'cancelled'] },
        waitingFor: { enum: ['human', 'external'] },
        waitingUntil: { type: 'string', format: 'date-time' },
      },
    })
    expect(schemaOf('assign_task')).toMatchObject({
      required: ['taskId', 'owner'],
      properties: { owner: { type: ['string', 'null'] } },
    })
    expect(schemaOf('ack')?.properties.messages).toMatchObject({
      type: 'array',
      items: {
        required: ['id', 'code'],
        properties: {
          id: { type: 'integer', description: "The message's id." },
          code: { type: 'string', description: 'The code that came with the message in `full`.' },
        },
      },
    })
    expect(schemaOf('send')?.required).toEqual(['to', 'text'])
    expect(schemaOf('send', 'worker')?.required).toEqual(['text'])
    expect(schemaOf('send', 'worker')?.properties).not.toHaveProperty('to')
  })
})

describe('a wrong call is refused with the reason', () => {
  const said = (name: ToolName, given: unknown, role: AgentRole | undefined = 'sensei', asText?: true) => {
    const checked = commands.check(name, given, { role, ...(asText && { asText }) })
    return checked.ok ? 'nothing was wrong' : checked.text
  }
  const move = { taskId: 12, from: 'todo', to: 'waiting', waitingFor: 'human' }
  const OFFSET = '`waitingUntil` needs a time with its offset, such as 2027-01-15T09:00:00+01:00.'
  const IDS = '`ids` is a list of ids, such as [412, 415].'
  const PAIR = 'Every message needs its `id` and its `code`. Nothing was cleared.'
  const PATHS = '`files` is a list of full paths, such as ["/tmp/login.png"].'

  const WRONG: [ToolName, unknown, string][] = [
    ['search', { q: 'login' }, 'search has no field `q`. Its fields: query, limit.'],
    ['search', {}, 'search needs `query`.'],
    ['search', undefined, 'search needs `query`.'],
    ['search', { query: '' }, 'search needs `query`.'],
    ['memorize', { text: ' \n' }, 'memorize needs `text`.'],
    ['search', { query: 'login', limit: 0 }, '`limit` is a whole number from 1 to 50.'],
    ['search', { query: 'login', limit: 51 }, '`limit` is a whole number from 1 to 50.'],
    ['set_task_status', {}, 'set_task_status needs `taskId`, `from` and `to`.'],
    ['set_task_status', { ...move, from: 'assigned' }, '`from` is todo, in-progress, waiting, done or cancelled.'],
    ['set_task_status', { ...move, waitingFor: 'sensei' }, '`waitingFor` is human or external.'],
    ['set_task_status', { ...move, waitingUntil: 'tomorrow' }, OFFSET],
    ['set_task_status', { ...move, waitingUntil: '2027-01-15T09:00:00' }, OFFSET],
    ['set_task_status', { ...move, waitingUntil: '2027-01-15' }, OFFSET],
    ['set_task_status', { ...move, waitingUntil: '2027-02-30T09:00:00Z' }, OFFSET],
    ['set_task_status', { ...move, to: 'done' }, '`waitingFor` goes only with `waiting`.'],
    [
      'set_task_status',
      { taskId: 12, from: 'waiting', to: 'done', waitingNote: 'x' },
      '`waitingNote` goes only with `waiting`.',
    ],
    [
      'set_task_status',
      { taskId: 12, from: 'waiting', to: 'done', waitingUntil: UNTIL },
      '`waitingUntil` goes only with `waiting`.',
    ],
    ['get_task', { taskId: '12' }, '`taskId` is a whole number.'],
    ['get_task', { taskId: 1.5 }, '`taskId` is a whole number.'],
    ['get_task', { taskId: 12, messages: 'yes' }, '`messages` is true or false.'],
    ['list_tasks', { status: 'open' }, '`status` is todo, in-progress, waiting, done or cancelled.'],
    ['create_task', { title: 7 }, '`title` is text.'],
    ['comment', { taskId: 12, text: null }, '`text` is text.'],
    [
      'create_task',
      { title: 'Dark mode', queue: BUILDER },
      'create_task has no field `queue`. Its fields: title, description, playbook.',
    ],
    ['update_task', { taskId: 12 }, 'update_task needs `title`, `description` or `playbook`.'],
    ['update_task', { taskId: 12, title: '' }, 'update_task needs `title`, `description` or `playbook`.'],
    ['assign_task', { taskId: 12 }, 'assign_task needs `owner`.'],
    ['send', { text: 'Hello' }, 'send needs `to`.'],
    ['send', { to: BUILDER, text: 'See this', files: ['login.png'] }, PATHS],
    ['inbox', { view: 'fetch' }, '`view` is summary or full.'],
    ['inbox', { ids: [412] }, '`ids` goes only with `full`.'],
    ['inbox', { view: 'full', ids: [] }, IDS],
    ['inbox', { view: 'full', ids: ['412'] }, IDS],
    ['ack', { messages: [] }, 'ack needs `messages`.'],
    ['ack', { messages: [{ id: 412 }] }, PAIR],
    ['ack', { messages: [{ id: 412, code: '' }] }, PAIR],
    ['ack', { messages: [{ id: 412, code: 'c0de' }, { code: 'c0de' }] }, PAIR],
    ['memorize', { text: 'x', scope: 'user' }, 'memorize has no field `scope`. Its fields: text, taskId.'],
    ['infra', { method: 'PUT', path: '/agents' }, '`method` is GET, POST, PATCH or DELETE.'],
    ['infra', { method: 'POST', path: '/triggers', body: '{}' }, '`body` is a JSON object.'],
    ['infra', { method: 'POST', path: '/triggers', body: [] }, '`body` is a JSON object.'],
    ['infra', { method: 'GET', path: '@example.com/agents' }, '`path` starts with "/", such as "/agents".'],
  ]
  for (const [name, given, text] of WRONG) {
    test(`${name} ${JSON.stringify(given)}`, () => expect(said(name, given)).toBe(text))
  }

  test('a worker is told what is the sensei’s, and has no `to`', () => {
    const own = [
      'create_task',
      'assign_task',
      'set_task_status',
      'update_task',
      'subscribe_agent',
      'unsubscribe_agent',
      'infra',
    ] as const
    for (const name of own) {
      expect(said(name, {}, 'worker')).toBe(`Only the sensei can use \`${name}\`. Ask the sensei with \`send\`.`)
    }
    expect(said('send', { to: ARCHITECT, text: 'Hello' }, 'worker')).toBe(
      'send has no field `to`. Its fields: text, taskId, files.',
    )
  })

  test('in an address numbers are text, and still have to be numbers', () => {
    expect(said('get_task', { taskId: 'twelve' }, 'worker', true)).toBe('`taskId` is a whole number.')
    expect(said('inbox', { view: 'full', ids: '412,x' }, 'worker', true)).toBe(IDS)
  })
})

describe('what a command gets', () => {
  const fields = (
    name: ToolName,
    given: unknown,
    caller: Parameters<typeof commands.check>[2] = { role: 'sensei' },
  ) => {
    const checked = commands.check(name, given, caller)
    if (!checked.ok) throw new Error(checked.text)
    return checked.fields
  }

  test('the fields as they were given, a time in UTC, and what stands for a field left out', () => {
    const move = { taskId: 12, from: 'todo', to: 'waiting', waitingFor: 'external' }
    expect(fields('set_task_status', { ...move, waitingUntil: '2026-03-09T09:00:00+01:00' })).toEqual({
      ...move,
      waitingUntil: UNTIL,
    } as never)
    expect(fields('assign_task', { taskId: 12, owner: null })).toEqual({ taskId: 12, owner: null })
    expect(fields('search', { query: 'login' })).toEqual({ query: 'login', limit: 8 })
    expect(fields('inbox', {})).toEqual({ view: 'summary' })
  })

  test('from an address the same', () => {
    const asText = { role: 'worker', asText: true } as const
    expect(fields('get_task', { taskId: '012', messages: 'true', before: '400' }, asText)).toEqual({
      taskId: 12,
      messages: true,
      before: 400,
    })
    expect(fields('inbox', { view: 'full', ids: '412,415' }, asText)).toEqual({ view: 'full', ids: [412, 415] })
  })

  test('the human’s own tooling, which has no role, can give every command', () => {
    expect(fields('assign_task', { taskId: 12, owner: BUILDER }, { role: undefined })).toBeTruthy()
  })
})

const facts = (over: Partial<AnswerFacts> = {}): AnswerFacts => ({
  now: NOW,
  caller: SENSEI,
  orchestrator: SENSEI,
  roleOf: (name) => (name === SENSEI ? 'sensei' : name === 'chat' ? 'user' : name === 'shop' ? 'peer' : 'worker'),
  task: task(),
  playbooks: ['release', 'review'],
  ...over,
})
type Case = { [N in keyof Results]: [N, Partial<Checked[N]>, Results[N], string, Partial<AnswerFacts>?] }[keyof Results]
const done = (...events: TaskEvent[]) => ({ ok: true, events }) as const
const no = <const R>(refusal: R) => ({ ok: false, refusal }) as const
const says = (all: Case[]) => {
  for (const [name, fields, result, text, over] of all) {
    test(`${name}: ${text}`, () => {
      const given = { taskId: 12, ...fields } as never
      expect(commands.textFor(name, given, result as never, facts(over))).toBe(text)
    })
  }
}

const todo = { task: task({ status: 'todo' }) }
const free = { task: task({ status: 'todo', owner: undefined }) }
const parked = { task: task({ status: 'waiting', waitingFor: 'human' }) }
const own = { task: task({ owner: SENSEI }) }
const byBuilder = { caller: BUILDER }

describe('what was done', () => {
  const handed = (agent?: AgentName, previousAgent?: AgentName) =>
    done({ type: 'task-handed', data: { ...(agent && { agent }), ...(previousAgent && { previousAgent }) } })
  const moved = (data: Extract<TaskEvent, { type: 'task-status' }>['data']) => done({ type: 'task-status', data })
  const updated = (data: Extract<TaskEvent, { type: 'task-updated' }>['data']) => done({ type: 'task-updated', data })
  const heard = (...hearers: AgentName[]) => ({ ok: true, hearers }) as const
  const subscription = { ok: true, data: { agent: ARCHITECT, actor: SENSEI } } as const

  says([
    [
      'create_task',
      { title: 'Dark mode' },
      { ok: true, taskId: 15 },
      'Created task 15: "Dark mode". It is in todo and has no owner.',
      { task: undefined },
    ],

    [
      'assign_task',
      { owner: ARCHITECT },
      handed(ARCHITECT, BUILDER),
      `Task 12 went from builder to architect: ${T}. It is in progress.`,
    ],
    ['assign_task', { owner: BUILDER }, handed(BUILDER), `Task 12 is with builder: ${T}. It is in todo.`, free],
    [
      'assign_task',
      { owner: ARCHITECT },
      handed(ARCHITECT, BUILDER),
      `Task 12 went from builder to architect: ${T}. It is waiting for the human.`,
      parked,
    ],
    [
      'assign_task',
      { owner: SENSEI },
      handed(SENSEI, BUILDER),
      `Task 12 went from builder to you: ${T}. It is in progress.`,
    ],
    [
      'assign_task',
      { owner: SENSEI },
      handed(SENSEI, BUILDER),
      `Task 12 went from builder to the sensei: ${T}. It is in progress.`,
      { caller: undefined },
    ],
    ['assign_task', { owner: null }, handed(undefined, BUILDER), `Task 12 is with nobody: ${T}. It is in todo.`, todo],
    ['assign_task', { owner: BUILDER }, done(), `Task 12 is with builder already: ${T}. Nothing was changed.`],
    ['assign_task', { owner: null }, done(), `Task 12 already had no owner: ${T}. Nothing was changed.`, free],

    ['hand_back', { note: 'Finished.' }, handed(SENSEI, BUILDER), `Task 12 is with the sensei: ${T}.`, byBuilder],

    [
      'set_task_status',
      {},
      moved({ from: 'todo', to: 'in-progress' }),
      `Task 12 went from todo to in progress: ${T}. builder owns it.`,
      todo,
    ],
    [
      'set_task_status',
      {},
      moved({ from: 'in-progress', to: 'done' }),
      `Task 12 went from in progress to done: ${T}. You own it.`,
      own,
    ],
    [
      'set_task_status',
      {},
      moved({ from: 'todo', to: 'cancelled' }),
      `Task 12 went from todo to cancelled: ${T}. Nobody owns it.`,
      free,
    ],
    [
      'set_task_status',
      {},
      moved({ from: 'in-progress', to: 'waiting', waitingFor: 'external', waitingUntil: UNTIL }),
      `Task 12 went from in progress to waiting for something outside, until 2026-03-09 08:00 UTC: ${T}. builder owns it.`,
    ],
    [
      'set_task_status',
      {},
      moved({ from: 'waiting', to: 'waiting', waitingFor: 'human' }),
      `Changed what task 12 waits for, to the human: ${T}. builder owns it.`,
      parked,
    ],
    [
      'set_task_status',
      {},
      moved({ from: 'waiting', to: 'waiting', waitingFor: 'external', waitingUntil: UNTIL }),
      `Changed what task 12 waits for, to something outside, until 2026-03-09 08:00 UTC: ${T}. builder owns it.`,
      parked,
    ],

    [
      'update_task',
      { title: 'x', playbook: null },
      updated({ title: 'x', playbook: null }),
      'Changed the title and the playbook of task 12.',
    ],
    [
      'update_task',
      { title: 'x', description: 'y' },
      updated({ description: 'y' }),
      'Changed the description of task 12.',
    ],
    ['update_task', { title: 'x' }, done(), `The title of task 12 was the same already: ${T}. Nothing was changed.`],
    [
      'update_task',
      { title: 'x', playbook: 'review' },
      done(),
      `The title and the playbook of task 12 were the same already: ${T}. Nothing was changed.`,
    ],

    [
      'comment',
      { text: 'x' },
      heard(SENSEI, ARCHITECT, 'tester'),
      'Recorded on task 12. It goes to the sensei, architect and tester.',
      byBuilder,
    ],
    ['comment', { text: 'x' }, heard(BUILDER), 'Recorded on task 12. It goes to builder.'],
    ['comment', { text: 'x' }, heard(), 'Recorded on task 12. Nobody else is subscribed to it.'],

    ['subscribe_agent', { agent: ARCHITECT }, subscription, 'architect is subscribed to task 12.'],
    ['unsubscribe_agent', { agent: ARCHITECT }, subscription, "architect isn't subscribed to task 12 any more."],

    ['send', { to: BUILDER, taskId: undefined }, { ok: true }, 'Sent to builder.', { task: undefined }],
    ['send', { to: BUILDER }, { ok: true }, 'Sent to builder. builder owns task 12.'],
    ['send', { to: ARCHITECT }, { ok: true }, 'Sent to architect. builder owns task 12, not architect.'],
    ['send', { to: BUILDER }, { ok: true }, 'Sent to builder. You own task 12, not builder.', own],
    ['send', { to: BUILDER }, { ok: true }, 'Sent to builder. Nobody owns task 12.', free],
    ['send', { to: 'chat' }, { ok: true }, 'Sent to chat.'],
    ['send', {}, { ok: true }, 'Sent to the sensei.', byBuilder],

    ['memorize', { taskId: undefined }, { ok: true }, 'Memorized.', { task: undefined }],
    ['memorize', {}, { ok: true }, 'Memorized, from task 12.'],
  ])
})

describe('why not, and what to do instead', () => {
  const since = { statusSince: '2025-11-03T09:00:00.000Z' }
  const REPORT = 'If you have something to report on task 12, use `comment`.'

  says([
    ['get_task', {}, no({ kind: 'unknown-task' }), 'There is no task 12.', { task: undefined }],
    ['comment', {}, no({ kind: 'unknown-task' }), 'There is no task 12.', { task: undefined }],
    [
      'assign_task',
      {},
      no({ kind: 'worker-forbidden', act: 'assign' }),
      'Only the sensei can use `assign_task`. Ask the sensei with `send`.',
      byBuilder,
    ],

    [
      'set_task_status',
      {},
      no({ kind: 'not-in-that-status', from: 'todo', status: 'done', ...since, owner: BUILDER }),
      "Task 12 isn't in todo. It is done since 3 November 2025, and builder owns it. Nothing was changed.",
    ],
    [
      'set_task_status',
      {},
      no({
        kind: 'not-in-that-status',
        from: 'in-progress',
        status: 'todo',
        statusSince: '2026-03-03T09:00:00.000Z',
        owner: undefined,
      }),
      "Task 12 isn't in progress. It is in todo since 3 March, and nobody owns it. Nothing was changed.",
    ],
    [
      'set_task_status',
      {},
      no({ kind: 'only-reopen', from: 'done', to: 'waiting' }),
      'Task 12 is done. A closed task can only be opened again, to todo or in progress.',
    ],
    ['set_task_status', {}, no({ kind: 'same-status', status: 'done' }), 'Task 12 is done already.'],
    ['set_task_status', {}, no({ kind: 'same-status', status: 'in-progress' }), 'Task 12 is in progress already.'],
    [
      'set_task_status',
      {},
      no({ kind: 'owner-required' }),
      'Task 12 has no owner, so nobody can start. Assign task 12 to an agent or to yourself first.',
    ],
    [
      'set_task_status',
      {},
      no({ kind: 'waiting-for-required' }),
      'Say whom task 12 waits for, with `waitingFor`: human or external.',
    ],

    [
      'assign_task',
      { owner: null },
      no({ kind: 'not-in-todo', status: 'in-progress' }),
      'Task 12 is in progress. Only a task in todo can be assigned to nobody. Set task 12 to todo first.',
    ],
    [
      'assign_task',
      { owner: 'bulider' },
      no({ kind: 'not-an-agent', name: 'bulider' }),
      'No agent called bulider has ever connected.',
    ],
    [
      'list_tasks',
      { owner: 'bulider' },
      no({ kind: 'not-an-agent', name: 'bulider' }),
      'No agent called bulider has ever connected.',
    ],
    [
      'subscribe_agent',
      { agent: 'bulider' },
      no({ kind: 'not-a-mailbox-holder', name: 'bulider' }),
      'No agent called bulider has ever connected.',
    ],

    [
      'create_task',
      { playbook: 'reviw' },
      no({ kind: 'unknown-playbook', playbook: 'reviw' }),
      'There is no playbook reviw. There are: release, review.',
    ],
    [
      'update_task',
      { playbook: 'reviw' },
      no({ kind: 'unknown-playbook', playbook: 'reviw' }),
      'There is no playbook reviw. This dojo has none.',
      { playbooks: [] },
    ],

    [
      'hand_back',
      {},
      no({ kind: 'not-the-owner', owner: ARCHITECT }),
      `Task 12 isn't yours to hand back. architect owns it. ${REPORT}`,
      byBuilder,
    ],
    [
      'hand_back',
      {},
      no({ kind: 'not-the-owner', owner: undefined }),
      `Task 12 isn't yours to hand back. Nobody owns it. ${REPORT}`,
      byBuilder,
    ],
    [
      'hand_back',
      {},
      no({ kind: 'not-the-owner', owner: SENSEI }),
      `Task 12 isn't yours to hand back. The sensei owns it. ${REPORT}`,
    ],
    [
      'hand_back',
      {},
      no({ kind: 'no-orchestrator' }),
      'No sensei has ever connected.',
      { caller: BUILDER, orchestrator: undefined },
    ],

    [
      'unsubscribe_agent',
      { agent: BUILDER },
      no({ kind: 'is-the-owner', owner: BUILDER }),
      "builder owns task 12, and the owner can't be unsubscribed. Assign task 12 to someone else first.",
    ],
    [
      'subscribe_agent',
      { agent: ARCHITECT },
      no({ kind: 'already-subscribed' }),
      'architect is subscribed to task 12 already.',
    ],
    [
      'unsubscribe_agent',
      { agent: ARCHITECT },
      no({ kind: 'not-subscribed' }),
      "architect isn't subscribed to task 12.",
    ],

    [
      'send',
      {},
      no({ kind: 'no-orchestrator' }),
      'No sensei has ever connected.',
      { caller: BUILDER, orchestrator: undefined },
    ],
    ['inbox', {}, no({ kind: 'no-mailbox' }), "Only an agent has a mailbox, and this call isn't from one."],
    ['ack', {}, no({ kind: 'no-mailbox' }), "Only an agent has a mailbox, and this call isn't from one."],
    ['send', {}, no({ kind: 'to-oneself' }), "You can't write to yourself."],
    ['send', {}, no({ kind: 'not-connected', name: 'chat' }), "chat isn't connected, so nothing was sent."],
    [
      'send',
      {},
      no({ kind: 'missing-file', path: '/tmp/login.png' }),
      'There is no file /tmp/login.png. Nothing was sent.',
    ],
    ['send', {}, no({ kind: 'takes-no-files', name: 'shop' }), "shop can't take files. Nothing was sent."],

    [
      'search',
      { query: 'what is it' },
      no({ kind: 'only-common-words' }),
      'There is nothing to search for in "what is it": it has only common words.',
    ],
    [
      'search',
      { query: 'login' },
      no({ kind: 'unread-source', source: 'wiki' }),
      "The wiki can't be read, so nothing was searched. Try again.",
    ],
  ])
})

describe('whom a message can go to', () => {
  const world: SendFacts = {
    orchestrator: SENSEI,
    taskExists: (id) => id === 12,
    isKnown: (name) => [SENSEI, BUILDER, 'chat', 'shop'].includes(name),
    takesFiles: (name) => name !== 'shop',
    isFile: (path) => path === '/tmp/login.png',
  }
  const refusal = (cmd: Partial<Parameters<typeof commands.refuseSend>[0]>, over: Partial<SendFacts> = {}) =>
    commands.refuseSend({ from: BUILDER, ...cmd }, { ...world, ...over })

  test('an agent, a chat, another dojo, and without `to` the sensei', () => {
    const files = ['/tmp/login.png']
    for (const cmd of [{}, { taskId: 12, files }, { from: SENSEI, to: 'chat', files }, { from: SENSEI, to: 'shop' }]) {
      expect(refusal(cmd)).toBeUndefined()
    }
  })

  test('and otherwise it says what is wrong', () => {
    expect(refusal({ taskId: 99 })).toEqual({ kind: 'unknown-task' })
    expect(refusal({}, { orchestrator: undefined })).toEqual({ kind: 'no-orchestrator' })
    expect(refusal({ to: BUILDER })).toEqual({ kind: 'to-oneself' })
    expect(refusal({ from: SENSEI })).toEqual({ kind: 'to-oneself' })
    expect(refusal({ to: 'bulider' })).toEqual({ kind: 'not-an-agent', name: 'bulider' })
    expect(refusal({ files: ['/tmp/login.png', '/tmp/no.png'] })).toEqual({ kind: 'missing-file', path: '/tmp/no.png' })
    expect(refusal({ to: 'shop', files: ['/tmp/login.png'] })).toEqual({ kind: 'takes-no-files', name: 'shop' })
  })
})

describe('list_tasks', () => {
  const dark = task({
    id: 15,
    title: 'Dark mode',
    status: 'todo',
    owner: undefined,
    statusSince: '2026-03-02T08:00:00.000Z',
    lastEventAt: '2026-03-02T08:00:00.000Z',
  })
  const logo = task({
    id: 18,
    title: 'New logo',
    status: 'waiting',
    owner: ARCHITECT,
    waitingFor: 'human',
    waitingUntil: UNTIL,
    statusSince: '2025-12-30T08:00:00.000Z',
    lastEventAt: '2026-03-01T08:00:00.000Z',
  })
  const closed = [task({ id: 3, status: 'done' }), task({ id: 4, status: 'cancelled', owner: ARCHITECT })]
  const board = [logo, ...closed, dark, task()]
  const list = (fields: Checked['list_tasks'] = {}, tasks = board) => commands.listTasks(tasks, fields, NOW)

  test('has the open ones, the one where something happened last first', () => {
    const { text, tasks } = list()
    expect(text.split('\n')).toEqual([
      '12 "Faster login page": in-progress since 3 March, owner builder, last event 4 March',
      '15 "Dark mode": todo since 2 March, no owner, last event 2 March',
      '18 "New logo": waiting since 30 December 2025, owner architect, waits for human until 2026-03-09 08:00 UTC, last event 1 March',
      '2 closed left out.',
    ])
    expect(tasks[0]).toEqual({
      id: 12,
      title: 'Faster login page',
      status: 'in-progress',
      statusSince: '2026-03-03T09:00:00.000Z',
      owner: BUILDER,
      lastEventAt: '2026-03-04T10:00:00.000Z',
    })
    expect(tasks[1]).not.toHaveProperty('owner')
    expect(tasks[2]).toMatchObject({ waitingFor: 'human', waitingUntil: UNTIL })
  })

  test('of two at the same moment the higher number comes first', () => {
    expect(list({}, [task({ id: 7 }), task({ id: 9 }), task({ id: 8 })]).tasks.map(({ id }) => id)).toEqual([9, 8, 7])
  })

  test('takes a status and an owner', () => {
    const ids = (fields: Checked['list_tasks']) => list(fields).tasks.map(({ id }) => id)
    expect(ids({ status: 'done' })).toEqual([3])
    expect(ids({ owner: ARCHITECT })).toEqual([18])
    expect(ids({ owner: BUILDER, status: 'todo' })).toEqual([])
    expect(list({ status: 'done' }).text).not.toContain('left out')
    expect(list({ owner: ARCHITECT }).text).toEndWith('\n1 closed left out.')
  })

  test('says that there are none', () => {
    expect(list({}, closed).text).toBe('No tasks.\n2 closed left out.')
    expect(list({ status: 'todo' }, closed)).toEqual({ text: 'No tasks.', tasks: [] })
    expect(list({}, [dark]).text).not.toContain('left out')
  })

  test('leaves out whole lines from the end, and says how many', () => {
    const many = Array.from({ length: 1000 }, (_, i) => task({ id: i + 1 }))
    const { text, tasks, more } = list({}, [...many, ...closed])
    const lines = text.split('\n')
    expect(text.length).toBeLessThanOrEqual(ANSWER_LIMIT)
    expect(text.length).toBeGreaterThan(ANSWER_LIMIT - 200)
    expect(lines.slice(-2)).toEqual([`${more} more didn't fit.`, '2 closed left out.'])
    expect(lines).toHaveLength(tasks.length + 2)
    expect(tasks.length + (more as number)).toBe(1000)
    expect(tasks[0]?.id).toBe(1000)
  })
})

describe('get_task', () => {
  const comment = (id: number, text = 'x') => ({ id, time: '2026-03-04T10:00:00.000Z', agent: BUILDER, text })
  const message = (id: number, text = 'x') => ({ id, time: '2026-03-04T10:00:00.000Z', from: BUILDER, text })
  const get = (about: Partial<Parameters<typeof commands.getTask>[1]> = {}, before?: number, of = task()) =>
    commands.getTask(of, { subscribers: [SENSEI, BUILDER], comments: [], ...about }, before)
  const ids = (items: readonly { id: number }[] | undefined) => items?.map(({ id }) => id)
  const long = 'x'.repeat(10_000)

  test('has the fields in their order, and none that the task doesn’t have', () => {
    const playbook = { id: 'review', name: 'Review', content: 'Read it twice.' }
    const waiting = task({
      previousOwners: [ARCHITECT],
      status: 'waiting',
      waitingFor: 'human',
      waitingNote: 'Which?',
      waitingUntil: UNTIL,
    })
    expect(Object.keys(get({ playbook, comments: [comment(1)], messages: [message(2)] }, undefined, waiting))).toEqual([
      ...[
        'id',
        'title',
        'status',
        'statusSince',
        'owner',
        'previousOwners',
        'waitingFor',
        'waitingNote',
        'waitingUntil',
      ],
      ...['description', 'playbook', 'subscribers', 'lastEventAt', 'comments', 'messages'],
    ])
    const plain = get({}, undefined, task({ owner: undefined }))
    for (const key of ['owner', 'waitingFor', 'playbook', 'messages', 'olderComments', 'createdAt']) {
      expect(plain).not.toHaveProperty(key)
    }
    expect(get({ messages: [] }).messages).toEqual([])
  })

  test('has the newest of the comments and messages that fit, whole, and the number of older ones', () => {
    const answer = get({
      comments: [1, 3, 5, 7].map((id) => comment(id, long)),
      messages: [2, 4, 6, 8].map((id) => message(id, long)),
    })
    expect([ids(answer.comments), answer.olderComments]).toEqual([[5, 7], 2])
    expect([ids(answer.messages), answer.olderMessages]).toEqual([[6, 8], 2])
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(ANSWER_LIMIT)
  })

  test('`before` goes on from there', () => {
    const answer = get({ comments: [1, 3, 5, 7].map((id) => comment(id)), messages: [message(2), message(6)] }, 5)
    expect([ids(answer.comments), ids(answer.messages)]).toEqual([[1, 3], [2]])
    expect(answer).not.toHaveProperty('olderComments')
  })

  test('the newest comes however long it is, or it could never be read', () => {
    const huge = 'x'.repeat(ANSWER_LIMIT)
    expect(ids(get({ comments: [comment(1), comment(2, huge)] }).comments)).toEqual([2])
    expect(ids(get({ comments: [comment(1), comment(2)] }, undefined, task({ description: huge })).comments)).toEqual([
      2,
    ])
  })
})

describe('the other answers that can be long', () => {
  const words = 'x'.repeat(10_000)
  const fits = (answer: unknown) => expect(JSON.stringify(answer).length).toBeLessThanOrEqual(ANSWER_LIMIT)

  test('search: whole results, and `more` counts those left out too', () => {
    const hit = (taskId: number): SearchHit => ({ source: 'task', taskId, title: 'T', snippet: words })
    const all = [1, 2, 3, 4, 5, 6].map(hit)
    const cut = commands.fitSearch({ results: all, more: 3 })
    expect(cut).toEqual({ results: all.slice(0, 4), more: 5 })
    fits(cut)
    expect(commands.fitSearch({ results: all.slice(0, 2) })).toEqual({ results: all.slice(0, 2) })
    expect(commands.fitSearch({ results: all.slice(0, 2), more: 3 }).more).toBe(3)
    expect(commands.fitSearch({ results: [] })).toEqual({ results: [] })
  })

  test('inbox: whole messages, and what wasn’t in the mailbox', () => {
    const mail = (id: number): Message => ({ id, time: '2026-03-04T10:00:00.000Z', code: 'c0de', text: words })
    const all = [1, 2, 3, 4, 5, 6].map(mail)
    const cut = commands.inbox({ messages: all })
    expect(cut).toEqual({ messages: all.slice(0, 4), more: 2 })
    fits(cut)
    expect(commands.inbox({ messages: [mail(1)], missing: [9] })).toEqual({ messages: [mail(1)], missing: [9] })
    expect(commands.inbox({ messages: [mail(1)], missing: [] })).toEqual({ messages: [mail(1)], missing: [] })
    expect(commands.inbox({ messages: [] })).toEqual({ messages: [] })
  })

  test('inbox: the summary has ages in words', () => {
    const line = (ageMs: number): SummaryLine => ({
      id: 412,
      from: BUILDER,
      text: 'builder wrote.',
      quote: 'Go on?',
      ageMs,
    })
    const minutes = [0.5, 1, 5, 119, 120, 1439, 1440, 3000]
    const ages = minutes.map((n) => line(n * 60_000))
    const answer = commands.inbox({ summary: ages })
    if (!('summary' in answer)) throw new Error('it was asked for the summary')
    expect(answer.summary.map(({ age }) => age)).toEqual([
      '0 minutes',
      '1 minute',
      '5 minutes',
      '119 minutes',
      '2 hours',
      '23 hours',
      'a day',
      '2 days',
    ])
    expect(answer.summary[2]).toEqual({
      id: 412,
      from: BUILDER,
      age: '5 minutes',
      text: 'builder wrote.',
      quote: 'Go on?',
    })
  })
})

test('ack says how many it cleared, how many are left, and which weren’t cleared and why', () => {
  expect(commands.ack({ cleared: [{ eventId: 412 }, { eventId: 415 }], notCleared: [] }, 0)).toEqual({
    cleared: 2,
    remaining: 0,
  })
  const notCleared = [
    { eventId: 418, why: 'wrong-code' },
    { eventId: 99, why: 'missing' },
  ] as const
  expect(commands.ack({ cleared: [], notCleared }, 1)).toEqual({
    cleared: 0,
    remaining: 1,
    notCleared: [
      { id: 418, why: 'wrong code' },
      { id: 99, why: 'not in your mailbox' },
    ],
  })
})
