/** The 16 tools, their words and their fields, and the check of a call (`contracts/commands.ts`). */

import type { CommandsContract, Tool, ToolName, Tools } from '../contracts/commands.ts'
import { list } from '../words.ts'
import {
  IDS,
  type Kind,
  NUMBER,
  numberTo,
  OBJECT,
  oneOf,
  PATHS,
  pairs,
  TEXT,
  TEXT_OR_NULL,
  TIME,
  YES_OR_NO,
} from './kinds.ts'

type Field = {
  kind: Kind
  words: string
  isRequired: boolean
  /** What the command gets if the caller leaves it out. */
  otherwise?: unknown
}

type Definition<Fields extends string = string> = {
  for: 'sensei' | 'worker' | 'both'
  words: string
  fields: Readonly<Record<Fields, Field>>
}

const must = (kind: Kind, words: string): Field => ({ kind, words, isRequired: true })
const may = (kind: Kind, words: string, otherwise?: unknown): Field => ({ kind, words, isRequired: false, otherwise })

const TASK = must(NUMBER, "The task's number.")
const STATUS = oneOf('todo', 'in-progress', 'waiting', 'done', 'cancelled')

const WORKERS_SEND: Definition<Exclude<keyof Tools['send'], 'to'>> = {
  for: 'worker',
  words: 'Write to the sensei: a question, an interim result, an answer. You keep your task.',
  fields: {
    text: must(TEXT, 'The message.'),
    taskId: may(NUMBER, 'The task it is about, so that it can be found there.'),
    files: may(PATHS, 'Files to send along, by their full path on this machine.'),
  },
}

const TOOLS: { readonly [N in ToolName]: Definition<keyof Tools[N] & string> } = {
  create_task: {
    for: 'sensei',
    words: 'Create a task. It starts in `todo` and has no owner yet. `assign_task` gives it one.',
    fields: {
      title: must(TEXT, 'What it is about, in a few words.'),
      description: may(
        TEXT,
        'What should come out of it and why, with everything that whoever works on it needs to know.',
      ),
      playbook: may(TEXT, 'The id of the playbook it follows. With `infra`, `GET /playbooks` lists them.'),
    },
  },
  assign_task: {
    for: 'sensei',
    words:
      "Set who has a task: an agent, or yourself. The status stays, so this doesn't start the task. `set_task_status` does.",
    fields: {
      taskId: TASK,
      owner: must(
        TEXT_OR_NULL,
        "The agent's name, or your own to take it yourself. `null` takes the owner away, only in `todo`.",
      ),
    },
  },
  hand_back: {
    for: 'worker',
    words:
      "Hand your task back to the sensei when you are finished or can't go on. To ask something and keep the task, use `send`.",
    fields: {
      taskId: TASK,
      note: must(
        TEXT,
        'Your report: what you did, and what should happen next, for example that the task can be closed.',
      ),
    },
  },
  set_task_status: {
    for: 'sensei',
    words:
      "Change a task's status: start it (`in-progress`), let it wait (`waiting`), close it (`done`, `cancelled`), or open it again. The owner stays. Starting needs an owner, waiting needs `waitingFor`. A closed task can only go to `todo` or `in-progress`.",
    fields: {
      taskId: TASK,
      from: must(STATUS, "The status it is in now. If that's wrong, nothing changes, and you learn how it stands."),
      to: must(
        STATUS,
        'The status it should be in. From `waiting` to `waiting` replaces whom it waits for, the note and the time.',
      ),
      waitingFor: may(
        oneOf('human', 'external'),
        'Whom it waits for: `human`, or `external` for something outside. Only with `waiting`, which needs it.',
      ),
      waitingNote: may(TEXT, 'What it waits for. Only with `waiting`.'),
      waitingUntil: may(
        TIME,
        "At this time you get a message. The status stays. Until then the task isn't on the daily list. With time and offset, such as 2027-01-15T09:00:00+01:00. Only with `waiting`.",
      ),
    },
  },
  update_task: {
    for: 'sensei',
    words:
      "Correct a task's title, description or playbook. What you give replaces the old one. To add something to its record, use `comment`.",
    fields: {
      taskId: TASK,
      title: may(TEXT, 'The new title.'),
      description: may(TEXT, 'The whole new description.'),
      playbook: may(TEXT_OR_NULL, 'The id of the new playbook. `null` takes it away.'),
    },
  },
  comment: {
    for: 'both',
    words:
      'Record something on a task, your own or any other, for whoever reads it later: a finding, a decision, a recommendation, a finished step. Everyone subscribed to the task hears about it.',
    fields: {
      taskId: TASK,
      text: must(TEXT, "Your note, written so that somebody who wasn't there understands it."),
    },
  },
  subscribe_agent: {
    for: 'sensei',
    words:
      "Let an agent hear what happens to a task that isn't its own. The owner is subscribed by itself, and stays so when the task goes to somebody else.",
    fields: { taskId: TASK, agent: must(TEXT, "The agent's name.") },
  },
  unsubscribe_agent: {
    for: 'sensei',
    words:
      "Stop an agent from hearing about a task, if you think it's time, for example when it gets a different task. You don't have to. The owner can't be unsubscribed.",
    fields: { taskId: TASK, agent: must(TEXT, "The agent's name.") },
  },
  send: {
    for: 'both',
    words: 'Write to an agent, to the human through a chat, or to another dojo. It changes nothing about a task.',
    fields: {
      to: must(TEXT, "The name of an agent, of the human's chat, or of another dojo."),
      ...WORKERS_SEND.fields,
    },
  },
  get_task: {
    for: 'both',
    words:
      'Read a task: its description, status, owner, everyone who owned it before, playbook, subscribers and comments. If not all comments fit, you get the newest and the number of older ones.',
    fields: {
      taskId: TASK,
      messages: may(YES_OR_NO, 'Also the messages that name the task.'),
      before: may(NUMBER, 'Comments, and messages if you ask for them, older than this id.'),
    },
  },
  list_tasks: {
    for: 'both',
    words:
      'List tasks, one line each: title, status and since when, owner, whom it waits for and until when, and when something last happened to it. Without `status` you get the open ones. Old, closed tasks are easier to find with `search`. If not all fit, you get those where something happened last, and how many are left out.',
    fields: {
      status: may(STATUS, 'Only tasks in this status.'),
      owner: may(TEXT, 'Only tasks of this agent.'),
    },
  },
  search: {
    for: 'both',
    words:
      'Search everything the dojo knows: the wiki, what was memorized since, all tasks with their comments, also closed ones, and the conversation with the human through a chat. It looks for whole words. If it finds nothing, nothing there contains any of them. A result shows where to read; read it before you rely on it.',
    fields: {
      query: must(TEXT, 'The words to look for.'),
      limit: may(numberTo(50), 'How many results at most. 8 without it.', 8),
    },
  },
  inbox: {
    for: 'both',
    words:
      "Read the messages waiting for you. If there are several, the summary shows which to read first. The human's come first. Reading clears nothing, only `ack` does.",
    fields: {
      view: may(
        oneOf('summary', 'full'),
        '`summary`, the default: one line per message, with its id, sender, age and how it starts. `full`: the whole messages, each with the code that `ack` needs.',
        'summary',
      ),
      ids: may(IDS, 'Only these messages, by their ids from the summary. Only with `full`.'),
    },
  },
  ack: {
    for: 'both',
    words:
      "Clear messages once you have decided what to do about each, even if that is nothing. Answering a message doesn't clear it, and Jean announces it again until you do. If one isn't cleared, the answer says which and why.",
    fields: {
      messages: must(
        pairs("The message's id.", 'The code that came with the message in `full`.'),
        'The messages to clear, each with its `id` and its `code`.',
      ),
    },
  },
  memorize: {
    for: 'both',
    words:
      'Record what will matter beyond the current task, for every agent in this dojo: a decision, a finding, how your human wants something done. The search finds it at once, and the librarian works it into the wiki at night. What concerns only one task goes in a `comment` on it.',
    fields: {
      text: must(
        TEXT,
        "One thing, written so that somebody who wasn't there understands it. If it corrects a page of the wiki, name the page.",
      ),
      taskId: may(NUMBER, 'The task it came up in.'),
    },
  },
  infra: {
    for: 'sensei',
    words:
      'Call Jean\'s HTTP API for what has no tool of its own: `GET /agents` for who is connected, `GET /playbooks` and `/playbooks/<id>`, `GET /permissions`, and triggers. `POST /triggers` creates one that sends `prompt` to `agent`: regularly with `cron`, such as "0 8 * * 1-5" in this machine\'s time zone, or once with `at`, such as 2027-01-15T09:00:00+01:00. You can name it with `id`. `GET /triggers` lists them, `POST /triggers/<id>/fire` fires one now, and `DELETE /triggers/<id>` removes it. Responses above ~48KB are truncated.',
    fields: {
      method: must(oneOf('GET', 'POST', 'PATCH', 'DELETE'), 'What to do there: `GET` only reads.'),
      path: must(TEXT, 'API path starting with "/", such as "/agents".'),
      body: may(OBJECT, 'The fields for a `POST` or `PATCH`, as a JSON object.'),
    },
  },
}

const definitionOf = (name: ToolName, isWorker: boolean): Definition =>
  isWorker && name === 'send' ? WORKERS_SEND : TOOLS[name]

function toolOf(name: ToolName, { words, fields }: Definition): Tool {
  const all = Object.entries(fields)
  return {
    name,
    description: words,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(
        all.map(([field, { kind, words }]) => [field, { ...kind.schema, description: words }]),
      ),
      required: all.filter(([, { isRequired }]) => isRequired).map(([field]) => field),
      additionalProperties: false,
    },
  }
}

export const toolsFor: CommandsContract['toolsFor'] = (role) =>
  (Object.keys(TOOLS) as ToolName[])
    .filter((name) => TOOLS[name].for === 'both' || TOOLS[name].for === role)
    .map((name) => toolOf(name, definitionOf(name, role === 'worker')))

// ── The check of a call ──────────────────────────────────────────

/** Fields that go only with a certain value of another one. */
const ONLY_WITH: Partial<Record<ToolName, { of: string; value: string; fields: readonly string[] }>> = {
  set_task_status: { of: 'to', value: 'waiting', fields: ['waitingFor', 'waitingNote', 'waitingUntil'] },
  inbox: { of: 'view', value: 'full', fields: ['ids'] },
}

const quoted = (fields: readonly string[], word: 'and' | 'or'): string =>
  list(
    fields.map((field) => `\`${field}\``),
    word,
  )

export const onlyTheSensei = (name: ToolName): string =>
  `Only the sensei can use \`${name}\`. Ask the sensei with \`send\`.`

/** The fields, or a text that says what is wrong. */
function read(name: ToolName, given: Record<string, unknown>, isWorker: boolean, asText: boolean): object | string {
  const { fields } = definitionOf(name, isWorker)
  const names = Object.keys(fields)
  const isLeftOut = (field: string) => given[field] === undefined || fields[field]?.kind.isEmpty?.(given[field])

  const unknown = Object.keys(given).find((field) => !names.includes(field))
  if (unknown !== undefined) return `${name} has no field \`${unknown}\`. Its fields: ${names.join(', ')}.`
  const missing = names.filter((field) => fields[field]?.isRequired && isLeftOut(field))
  if (missing.length > 0) return `${name} needs ${quoted(missing, 'and')}.`
  const changes = names.filter((field) => field !== 'taskId')
  if (name === 'update_task' && changes.every(isLeftOut)) return `${name} needs ${quoted(changes, 'or')}.`

  const values: Record<string, unknown> = {}
  for (const [field, { kind, otherwise }] of Object.entries(fields)) {
    if (isLeftOut(field)) {
      if (otherwise !== undefined) values[field] = otherwise
      continue
    }
    const value = given[field]
    const checked = kind.read(asText && typeof value === 'string' && kind.fromText ? kind.fromText(value) : value)
    if (checked === undefined) return kind.wrong(field)
    values[field] = checked
  }
  const only = ONLY_WITH[name]
  const misplaced = only && values[only.of] !== only.value && only.fields.find((field) => field in values)
  return misplaced ? `\`${misplaced}\` goes only with \`${only.value}\`.` : values
}

export const check: CommandsContract['check'] = (name, given, { role, asText = false }) => {
  const isWorker = role === 'worker'
  if (isWorker && TOOLS[name].for === 'sensei') return { ok: false, text: onlyTheSensei(name) }
  const fields = read(name, Object(given ?? {}), isWorker, asText)
  return typeof fields === 'string' ? { ok: false, text: fields } : { ok: true, fields: fields as never }
}
