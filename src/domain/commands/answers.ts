/** What a command answers: what was done, or why not and what to do instead (`contracts/commands.ts`). */

import type { AnswerFacts, Checked, CommandsContract, Results } from '../contracts/commands.ts'
import type { Task, TaskEvent } from '../contracts/tasks.ts'
import type { AgentName } from '../contracts/vocabulary.ts'
import { capitalized, list, statusWords, timeWords, waitsFor } from '../words.ts'
import { dayWords } from './days.ts'
import { onlyTheSensei } from './tools.ts'

type Done<N extends keyof Results> = Extract<Results[N], { ok: true }>
type Refusal = Extract<Results[keyof Results], { ok: false }>['refusal']
/** Every command names its task the same way. */
type AnyFields = { taskId?: number; agent?: AgentName; query?: string }

// ── Who and what ─────────────────────────────────────────────────

function whom(name: AgentName | undefined, { caller, orchestrator }: AnswerFacts): string {
  if (name === undefined) return 'nobody'
  if (name === caller) return 'you'
  return name === orchestrator ? 'the sensei' : name
}

/** "builder owns", "you own". At the start of a sentence a name stays as it is. */
function owns(owner: AgentName | undefined, facts: AnswerFacts, isStart = true): string {
  const who = whom(owner, facts)
  return `${isStart && who !== owner ? capitalized(who) : who} ${who === 'you' ? 'own' : 'owns'}`
}

function taskIn({ task }: AnswerFacts): Task {
  if (task === undefined) throw new Error('This answer needs the task.')
  return task
}
const title = (facts: AnswerFacts): string => `"${taskIn(facts).title}"`

/** "It is in todo." */
const stands = (status: string, waitingFor?: string): string =>
  status === 'todo' ? 'in todo' : statusWords(status, waitingFor)

const dataOf = <T extends TaskEvent['type']>(events: readonly TaskEvent[], type: T) =>
  events.find((event): event is Extract<TaskEvent, { type: T }> => event.type === type)?.data as
    | Extract<TaskEvent, { type: T }>['data']
    | undefined

const TASK_FIELDS = ['title', 'description', 'playbook'] as const
const fieldsIn = (data: { [F in (typeof TASK_FIELDS)[number]]?: unknown }): string[] =>
  TASK_FIELDS.filter((field) => data[field] !== undefined).map((field) => `the ${field}`)

// ── What was done ────────────────────────────────────────────────

/** Those that only read have no text for what they found. */
type Doing = { [N in keyof Results]: [Done<N>] extends [never] ? never : N }[keyof Results]

const DONE: { [N in Doing]: (fields: Checked[N], result: Done<N>, facts: AnswerFacts) => string } = {
  create_task: ({ title }, { taskId }) => `Created task ${taskId}: "${title}". It is in todo and has no owner.`,

  assign_task: ({ taskId, owner }, { events }, facts) => {
    const handed = dataOf(events, 'task-handed')
    if (handed === undefined) {
      const already = owner === null ? 'already had no owner' : `is with ${whom(owner, facts)} already`
      return `Task ${taskId} ${already}: ${title(facts)}. Nothing was changed.`
    }
    const { agent, previousAgent } = handed
    const change =
      agent !== undefined && previousAgent !== undefined
        ? `went from ${whom(previousAgent, facts)} to ${whom(agent, facts)}`
        : `is with ${whom(agent, facts)}`
    const { status, waitingFor } = taskIn(facts)
    return `Task ${taskId} ${change}: ${title(facts)}. It is ${stands(status, waitingFor)}.`
  },

  hand_back: ({ taskId }, _done, facts) => `Task ${taskId} is with the sensei: ${title(facts)}.`,

  set_task_status: ({ taskId, ...fields }, { events }, facts) => {
    const { from, to, waitingFor, waitingUntil } = dataOf(events, 'task-status') ?? fields
    const until = waitingUntil === undefined ? '' : `, until ${timeWords(waitingUntil)}`
    const change =
      from === 'waiting' && to === 'waiting' && waitingFor !== undefined
        ? `Changed what task ${taskId} waits for, to ${waitsFor(waitingFor)}`
        : `Task ${taskId} went from ${statusWords(from)} to ${statusWords(to, waitingFor)}`
    return `${change}${until}: ${title(facts)}. ${owns(taskIn(facts).owner, facts)} it.`
  },

  update_task: ({ taskId, ...fields }, { events }, facts) => {
    const updated = dataOf(events, 'task-updated')
    if (updated !== undefined) return `Changed ${list(fieldsIn(updated), 'and')} of task ${taskId}.`
    const same = fieldsIn(fields)
    const were = same.length === 1 ? 'was' : 'were'
    return `${capitalized(list(same, 'and'))} of task ${taskId} ${were} the same already: ${title(facts)}. Nothing was changed.`
  },

  comment: ({ taskId }, { hearers }, facts) => {
    if (hearers.length === 0) return `Recorded on task ${taskId}. Nobody else is subscribed to it.`
    const names = hearers.map((name) => whom(name, facts))
    return `Recorded on task ${taskId}. It goes to ${list(names, 'and')}.`
  },

  subscribe_agent: ({ taskId, agent }) => `${agent} is subscribed to task ${taskId}.`,
  unsubscribe_agent: ({ taskId, agent }) => `${agent} isn't subscribed to task ${taskId} any more.`,

  send: ({ to: given, taskId }, _done, facts) => {
    const to = given ?? facts.orchestrator
    const sent = `Sent to ${whom(to, facts)}.`
    if (taskId === undefined || to === undefined || to === facts.orchestrator || facts.roleOf(to) !== 'worker') {
      return sent
    }
    const { owner } = taskIn(facts)
    const notThem = owner === undefined || owner === to ? '' : `, not ${to}`
    return `${sent} ${owns(owner, facts)} task ${taskId}${notThem}.`
  },

  memorize: ({ taskId }) => (taskId === undefined ? 'Memorized.' : `Memorized, from task ${taskId}.`),
}

// ── Why not ──────────────────────────────────────────────────────

function whyNot(name: keyof Results, refusal: Refusal, fields: AnyFields, facts: AnswerFacts): string {
  const task = `task ${fields.taskId}`
  const Task = `Task ${fields.taskId}`
  switch (refusal.kind) {
    case 'unknown-task':
      return `There is no ${task}.`
    case 'worker-forbidden':
      return onlyTheSensei(name)
    case 'not-an-agent':
    case 'not-a-mailbox-holder':
      return `No agent called ${refusal.name} has ever connected.`
    case 'no-orchestrator':
      return 'No sensei has ever connected.'
    case 'unknown-playbook': {
      const { playbooks } = facts
      const others = playbooks.length === 0 ? 'This dojo has none.' : `There are: ${playbooks.join(', ')}.`
      return `There is no playbook ${refusal.playbook}. ${others}`
    }

    case 'not-in-that-status': {
      const { from, status, statusSince, owner } = refusal
      const since = `${stands(status)} since ${dayWords(statusSince, facts.now)}`
      return `${Task} isn't ${stands(from)}. It is ${since}, and ${owns(owner, facts, false)} it. Nothing was changed.`
    }
    case 'only-reopen':
      return `${Task} is ${refusal.from}. A closed task can only be opened again, to todo or in progress.`
    case 'same-status':
      return `${Task} is ${stands(refusal.status)} already.`
    case 'owner-required':
      return `${Task} has no owner, so nobody can start. Assign ${task} to an agent or to yourself first.`
    case 'waiting-for-required':
      return `Say whom ${task} waits for, with \`waitingFor\`: human or external.`

    case 'not-in-todo':
      return `${Task} is ${stands(refusal.status)}. Only a task in todo can be assigned to nobody. Set ${task} to todo first.`
    case 'not-the-owner': {
      // The caller isn't told "you own it" about a task that isn't its to hand back.
      const owner = owns(refusal.owner, { ...facts, caller: undefined })
      return `${Task} isn't yours to hand back. ${owner} it. If you have something to report on ${task}, use \`comment\`.`
    }

    case 'is-the-owner':
      return `${owns(refusal.owner, facts)} ${task}, and the owner can't be unsubscribed. Assign ${task} to someone else first.`
    case 'already-subscribed':
      return `${fields.agent} is subscribed to ${task} already.`
    case 'not-subscribed':
      return `${fields.agent} isn't subscribed to ${task}.`

    case 'no-mailbox':
      return "Only an agent has a mailbox, and this call isn't from one."
    case 'to-oneself':
      return "You can't write to yourself."
    case 'not-connected':
      return `${refusal.name} isn't connected, so nothing was sent.`
    case 'missing-file':
      return `There is no file ${refusal.path}. Nothing was sent.`
    case 'takes-no-files':
      return `${refusal.name} can't take files. Nothing was sent.`

    case 'only-common-words':
      return `There is nothing to search for in "${fields.query}": it has only common words.`
    case 'unread-source':
      return `The ${refusal.source} can't be read, so nothing was searched. Try again.`
  }
}

export const textFor: CommandsContract['textFor'] = (name, fields, result, facts) => {
  if (!result.ok) return whyNot(name, result.refusal, fields as AnyFields, facts)
  return (DONE[name as Doing] as (...of: unknown[]) => string)(fields, result, facts)
}

export const refuseSend: CommandsContract['refuseSend'] = (cmd, facts) => {
  const { from, to = facts.orchestrator, taskId, files = [] } = cmd
  if (taskId !== undefined && !facts.taskExists(taskId)) return { kind: 'unknown-task' }
  if (to === undefined) return { kind: 'no-orchestrator' }
  if (to === from) return { kind: 'to-oneself' }
  if (!facts.isKnown(to)) return { kind: 'not-an-agent', name: to }
  if (files.length > 0 && !facts.takesFiles(to)) return { kind: 'takes-no-files', name: to }
  const path = files.find((file) => !facts.isFile(file))
  return path === undefined ? undefined : { kind: 'missing-file', path }
}
