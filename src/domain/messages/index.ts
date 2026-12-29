/** What an agent reads in its mailbox (`contracts/messages.ts` has every text). */

import type { MessageNames, MessagesContract } from '../contracts/messages.ts'
import type { TaskMoment } from '../contracts/tasks.ts'
import {
  type AgentName,
  type KindDataMap,
  type KnownKind,
  type Time,
  taskIdFromStream,
} from '../contracts/vocabulary.ts'
import { isName } from '../names.ts'

type About = {
  reader: AgentName
  names: MessageNames
  moment: TaskMoment | undefined
  taskId: number | undefined
}

/** For whatever a sentence can't do without. `tell` catches it. */
function need<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) throw new Error(`Missing: ${what}.`)
  return value
}

// ── Names ────────────────────────────────────────────────────────

function called(someone: AgentName | undefined, { names }: About): string {
  const name = need(someone, 'the name of an agent')
  if (name === names.orchestrator) return 'the sensei'
  if (name === 'cli') return 'someone on the command line'
  if (name === 'api') return 'someone using the HTTP API'
  return names.roleOf(name) === 'user' ? 'the human' : name
}

/** At the start of a sentence. A name stays exactly as it is. */
function by(name: AgentName | undefined, about: About): string {
  const words = called(name, about)
  return words === name ? words : capitalized(words)
}

const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

/** A chat that connects isn't the human, who may be asleep. */
function session(name: AgentName | undefined, about: About): string {
  const role = about.names.roleOf(need(name, 'agent'))
  return role === 'user' ? `The human's chat ${name}` : role === 'peer' ? `The dojo ${name}` : by(name, about)
}

const whom = (name: AgentName | undefined, about: About): string =>
  name === undefined ? 'nobody' : name === about.reader ? 'you' : called(name, about)

// ── Tasks ────────────────────────────────────────────────────────

const titleOf = (id: number, { names }: About): string => `"${need(names.titleOf(id), `the title of task ${id}`)}"`
const title = (about: About): string => titleOf(need(about.taskId, 'the task'), about)
const task = (about: About): string => `task ${need(about.taskId, 'the task')}`

function list(parts: readonly string[], word: 'and' | 'or'): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} ${word} ${parts.at(-1)}`
}

const withTitles = (ids: readonly number[], about: About): string[] => ids.map((id) => `${id} ${titleOf(id, about)}`)

/** "task 12, T" or "tasks 12 T and 15 T". */
function named(taskIds: readonly number[] | undefined, about: About): { ids: readonly number[]; words: string } {
  const ids = need(taskIds, 'taskIds')
  const first = need(ids[0], 'taskIds')
  const words =
    ids.length === 1 ? `task ${first}, ${titleOf(first, about)}` : `tasks ${list(withTitles(ids, about), 'and')}`
  return { ids, words }
}

const wasOrWere = (ids: readonly number[]): string => (ids.length === 1 ? ', was' : ' were')

const waitsFor = (party: string): string => (party === 'external' ? 'something outside' : `the ${party}`)

function statusWords(status: string, waitingFor: string | undefined): string {
  if (status === 'in-progress') return 'in progress'
  return status === 'waiting' && waitingFor !== undefined ? `waiting for ${waitsFor(waitingFor)}` : status
}

function statusNow({ moment }: About): string {
  const { status, waitingFor } = need(moment, 'how the task stood')
  return `Status: ${statusWords(status, waitingFor)}.`
}

// ── Times and numbers ────────────────────────────────────────────

const timeWords = (time: Time): string => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`

function howLong(minutes: number | undefined): string {
  const days = Math.floor(need(minutes, 'quietMinutes') / 1440)
  if (days === 0) return count(need(minutes, 'quietMinutes'), 'minute')
  return days === 1 ? 'a day' : `${days} days`
}

const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`

// ── The texts ────────────────────────────────────────────────────

/** The kinds that no agent ever reads. Any other needs a text below. */
type Unread =
  | 'task-unsubscribed'
  | 'ack'
  | 'nudge'
  | 'start'
  | 'memory'
  | 'agent-idle'
  | 'permission-request'
  | 'trigger-created'
  | 'trigger-updated'
  | 'trigger-removed'
  | 'playbook-created'
  | 'playbook-updated'
  | 'playbook-removed'
  | 'headless-completed'

const TEXTS: { [K in Exclude<KnownKind, Unread>]: (data: KindDataMap[K], about: About) => string } = {
  'task-handed': ({ agent, actor, note }, about) => {
    const words = `${whom(agent, about)}: ${title(about)}. ${statusNow(about)}`
    // Only a hand-back has a note.
    if (note !== undefined) return `${by(actor, about)} handed ${task(about)} back to ${words}`
    const assigned = `${by(actor, about)} assigned ${task(about)} to ${words}`
    if (agent !== about.reader) return assigned
    return about.moment?.status === 'in-progress'
      ? `${assigned} Load ${task(about)} and start.`
      : `${assigned} Don't start until ${task(about)} is in progress.`
  },

  'task-status': ({ from, to, actor, waitingFor, waitingUntil }, about) => {
    const { owner } = need(about.moment, 'how the task stood')
    const until = to === 'waiting' && waitingUntil !== undefined ? `, until ${timeWords(waitingUntil)}` : ''
    const change =
      from === 'waiting' && to === 'waiting'
        ? `changed what ${task(about)} waits for, to ${waitsFor(need(waitingFor, 'waitingFor'))}`
        : `set ${task(about)} from ${statusWords(need(from, 'from'), undefined)} to ${statusWords(need(to, 'to'), waitingFor)}`
    const text = `${by(actor, about)} ${change}${until}: ${title(about)}. Owner: ${whom(owner, about)}.`
    return owner === about.reader && to === 'in-progress' ? `${text} Load ${task(about)} and start.` : text
  },

  'task-due': (_data, about) => `The time set for ${task(about)} has come: ${title(about)}. ${statusNow(about)}`,

  'task-created': ({ actor }, about) => `${by(actor, about)} created ${task(about)}: ${title(about)}.`,

  'task-updated': (data, about) => {
    const changed = (['title', 'description', 'playbook'] as const).filter((field) => data[field] !== undefined)
    need(changed[0], 'what changed')
    const what = list(
      changed.map((field) => `the ${field}`),
      'and',
    )
    return `${by(data.actor, about)} changed ${what} of ${task(about)}: ${title(about)}. If you are working on ${task(about)}, load it again.`
  },

  'task-comment': ({ agent }, about) => `${by(agent, about)} commented on ${task(about)}: ${title(about)}.`,

  'task-subscribed': ({ actor }, about) =>
    `${by(actor, about)} subscribed you to ${task(about)}: ${title(about)}. You'll get a message when something happens to ${task(about)}. This didn't change its owner.`,

  send: ({ from, text, senderRole }, about) => {
    if (from === 'infra') return need(text, 'text')
    if (senderRole === 'peer') return `The dojo ${need(from, 'from')} wrote.`
    const which = about.taskId === undefined ? undefined : `about ${task(about)}: ${title(about)}.`
    const isChat = about.names.roleOf(from) === 'user'
    const wrote = `${by(from, about)} wrote${isChat ? `, through ${from}` : ''}`
    // Only the sensei can write to a chat. A worker's `send` goes to the sensei.
    if (isChat && about.reader === about.names.orchestrator) {
      return `${wrote}. Answer there, with \`send\`.${which ? ` It is ${which}` : ''}`
    }
    return which ? `${wrote}, ${which}` : `${wrote}.`
  },

  'task-reminder': ({ taskIds }, about) => {
    const ids = need(taskIds, 'taskIds')
    need(ids[0], 'taskIds')
    const they = ids.length === 1 ? 'it stands' : 'they stand'
    return `${count(ids.length, 'open task')} had no change and no comment for a day: ${withTitles(ids, about).join(', ')}. \`list_tasks\` shows how ${they}.`
  },

  'agent-probe': ({ probeKind, quietMinutes, taskIds }, about) => {
    const quiet = `you made no call to Jean for ${howLong(quietMinutes)}`
    if (need(probeKind, 'probeKind') === 'idle') {
      return `${capitalized(quiet)}, and had no task in progress or waiting. Are you still there? If you are, acknowledge this message, that's enough.`
    }
    const { ids, words } = named(taskIds, about)
    const isOne = ids.length === 1
    if (about.reader === about.names.orchestrator) {
      const next = isOne
        ? 'Go on with the task, close it, or assign it to an agent. If nobody in the dojo can go on with it, set it to waiting.'
        : 'Go on with each task, close it, or assign it to an agent. If nobody in the dojo can go on with one, set that task to waiting.'
      return `${capitalized(words)}${wasOrWere(ids)} in progress with you, and ${quiet}. ${next}`
    }
    const which = isOne ? 'the task' : `task ${list(ids.map(String), 'or')}`
    const back = isOne ? `task ${ids[0]}` : 'that task'
    return (
      `Are you still working on ${words}? ${isOne ? 'It was' : 'They were'} in progress with you, and ${quiet}. ` +
      'If you are still working, acknowledge this message and go on. If you are waiting for an answer, send your question again. ' +
      `If ${which} is finished or you can't go on with it, hand ${back} back to the sensei with \`hand_back\`.`
    )
  },

  'worker-status': ({ agent, status, quietMinutes, taskIds }, about) => {
    if (need(status, 'status') === 'recovered') return `${by(agent, about)} made a call to Jean again.`
    const { ids, words } = named(taskIds, about)
    const connection = status === 'down' ? "wasn't connected" : 'was connected'
    return `${by(agent, about)} made no call to Jean for ${howLong(quietMinutes)}. ${capitalized(words)}${wasOrWere(ids)} in progress with ${called(agent, about)}. Its session ${connection}.`
  },

  register: ({ agent }, about) => `${session(agent, about)} connected.`,
  disconnect: ({ agent }, about) => `${session(agent, about)} disconnected.`,
  'trigger-fired': ({ triggerId }) => `The trigger ${need(triggerId, 'triggerId')} fired.`,

  'wiki-consolidated': ({ pagesUpdated = 0, pagesCreated = 0, anomalies = [] }) => {
    const text = `The librarian updated the wiki: ${count(pagesUpdated, 'page')} changed, ${pagesCreated} new.`
    if (anomalies.length === 0) return text
    const [them, answers] = anomalies.length === 1 ? ['it', 'answer'] : ['them', 'answers']
    return `${text} It couldn't settle ${count(anomalies.length, 'thing')}. Settle ${them} or ask the human, and memorize the ${answers}.`
  },

  greet: () =>
    'You connected. If you need to get up to speed, `list_tasks` shows the open tasks, and `GET /history?last=20` with the tool `infra` shows what happened last.',
}

type Teller = (data: unknown, about: About) => string

/** Whatever is wrong with an event, its message can still be read and cleared. */
function tell(kind: string, data: unknown, about: About): { text: string; untold?: string } {
  try {
    if (!Object.hasOwn(TEXTS, kind)) throw new Error('There is no text for this kind.')
    return { text: (TEXTS as unknown as Record<string, Teller>)[kind]?.(data, about) as string }
  } catch (error) {
    return { text: `This can't be told in full: ${kind}.`, untold: (error as Error).message }
  }
}

/** The field with somebody else's words. */
const QUOTED: Readonly<Record<string, string>> = {
  send: 'text',
  'task-comment': 'text',
  'task-handed': 'note',
  'task-status': 'waitingNote',
  'trigger-fired': 'prompt',
  'wiki-consolidated': 'anomalies',
}

function quoteIn(kind: string, data: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(QUOTED, kind) || data.from === 'infra') return undefined
  const words = data[QUOTED[kind] as string]
  const quote = Array.isArray(words) ? words.join('\n') : words
  return isName(quote) ? quote : undefined
}

// ── The contract ─────────────────────────────────────────────────

export const messages: MessagesContract = {
  messageFor({ event, code }, reader, names, moment) {
    const data = (event.data ?? {}) as Record<string, unknown>
    // What another dojo names is one of its own tasks.
    const taskId = data.senderRole === 'peer' ? undefined : taskIdFromStream(event.stream)
    const quote = quoteIn(event.type, data)
    const { sentAt, attachments } = data as Partial<KindDataMap['send']>
    const { text, untold } = tell(event.type, data, { reader, names, moment, taskId })
    const message = {
      id: event.id,
      time: sentAt ?? event.ts,
      ...(taskId !== undefined && { taskId }),
      code,
      text,
      ...(quote !== undefined && { quote }),
      ...(attachments?.length && { files: attachments }),
    }
    return { message, ...(untold !== undefined && { untold }) }
  },

  lineFor({ total, blocking }) {
    if (total === 0) return undefined
    const isOne = total === 1
    const fromHuman = blocking === 0 ? '' : isOne ? ', from the human' : `, ${blocking} from the human`
    const [them, clears] = isOne ? ['it', 'clears it'] : ['them', 'clears them']
    return `[inbox] ${count(total, 'message')} pending${fromHuman}. Read ${them} with the inbox tool when you finish the current step; acking is what ${clears}.`
  },
}
