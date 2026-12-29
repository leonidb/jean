/** One call of a tool: checked, done and answered, each by the module it belongs to. */

import { commands } from '../commands/index.ts'
import type { AnswerFacts, Checked, InboxAnswer, Results } from '../contracts/commands.ts'
import type { Answer, Call, CoreContract, Done, HandOver, NewEvent, Outside } from '../contracts/core.ts'
import type { Roles, TaskEvent } from '../contracts/tasks.ts'
import {
  type AgentName,
  type AgentRole,
  MEMORY_STREAM,
  SYSTEM_STREAM,
  type TaskCommentData,
  taskStream,
} from '../contracts/vocabulary.ts'
import { knowledge } from '../knowledge/index.ts'
import { mailbox } from '../mailbox/index.ts'
import { playbooks } from '../playbooks/index.ts'
import { tasks } from '../tasks/index.ts'
import { commentsIn, logUpTo, messagesIn, searchDocs } from './record.ts'
import {
  hasMailbox,
  isAgent,
  mailOf,
  messageFor,
  orchestratorOf,
  readersOf,
  roleOf,
  send,
  viewFor,
  type Whole,
  wholeOf,
} from './state.ts'

type Tool = Call['tool']

type Of = {
  state: Whole
  outside: Outside
  caller: AgentName | undefined
  /** Who it was, for the event. */
  actor: AgentName
  actorRole: AgentRole | undefined
}

/** The answer in words, with the events that made it true. */
type Say<N extends Tool> = (result: Results[N], events?: readonly NewEvent[]) => Done

const show = (data: Extract<Answer, { ok: true }>['data'], text?: string): Done => ({
  events: [],
  answer: { ok: true, ...(text !== undefined && { text }), data },
})

// ── Facts ────────────────────────────────────────────────────────

const rolesIn = (state: Whole): Roles => ({
  orchestrator: orchestratorOf(state),
  isWorker: (name) => name !== orchestratorOf(state) && roleOf(state, name) === 'worker',
})
const playbookIn = (state: Whole) => (id: string) => playbooks.playbookOf(state.playbooks, id) !== undefined
const taskIn = (state: Whole, id: number | undefined) => (id === undefined ? undefined : tasks.taskOf(state.tasks, id))

const factsFor = ({ state, outside, caller }: Of, taskId: number | undefined): AnswerFacts => ({
  now: outside.now,
  caller,
  orchestrator: orchestratorOf(state),
  roleOf: (name) => roleOf(state, name),
  task: taskIn(state, taskId),
  playbooks: playbooks.all(state.playbooks).map(({ id }) => id),
})

// ── Parts of several tools ───────────────────────────────────────

const UNKNOWN_TASK = { ok: false, refusal: { kind: 'unknown-task' } } as const
const NO_MAILBOX = { ok: false, refusal: { kind: 'no-mailbox' } } as const

const onTask = (taskId: number, decision: { ok: true; events: readonly TaskEvent[] } | { ok: false }): NewEvent[] =>
  decision.ok ? decision.events.map((event) => ({ ...event, stream: taskStream(taskId) })) : []

function showMail(answer: InboxAnswer, { state, actor }: Of): Done {
  const ids = ('messages' in answer ? answer.messages : answer.summary).map(({ id }) => id)
  const untold = mailbox.select(state.mailbox, actor, ids, viewFor(state, actor)).events.flatMap((mail) => {
    const { untold: why } = messageFor(state, actor, mail)
    return why === undefined ? [] : [{ id: mail.event.id, why }]
  })
  return { ...show(answer), ids, ...(untold.length > 0 && { untold }) }
}

// ── The tools ────────────────────────────────────────────────────

const TOOLS: { [N in Tool]: (fields: Checked[N], of: Of, say: Say<N>) => Done | HandOver<Done> } = {
  create_task({ title, description = '', playbook }, { state, actor, actorRole }, say) {
    const data = { title, description, ...(playbook !== undefined && { playbook }), actor }
    const decision = tasks.decideCreate(data, rolesIn(state), playbookIn(state), actorRole)
    const taskId = tasks.nextTaskId(state.tasks)
    return say(decision.ok ? { ok: true, taskId } : decision, onTask(taskId, decision))
  },

  assign_task(fields, { state, actor, actorRole }, say) {
    const decision = tasks.decideAssign(state.tasks, { ...fields, actor, actorRole }, rolesIn(state))
    return say(decision, onTask(fields.taskId, decision))
  },

  hand_back(fields, { state, actor, actorRole }, say) {
    const decision = tasks.decideHandBack(state.tasks, { ...fields, actor, actorRole }, rolesIn(state))
    return say(decision, onTask(fields.taskId, decision))
  },

  set_task_status(fields, { state, actor, actorRole }, say) {
    const decision = tasks.decideStatus(state.tasks, { ...fields, actor, actorRole })
    return say(decision, onTask(fields.taskId, decision))
  },

  update_task(fields, { state, actor, actorRole }, say) {
    const decision = tasks.decideUpdate(state.tasks, { ...fields, actor, actorRole }, playbookIn(state))
    return say(decision, onTask(fields.taskId, decision))
  },

  subscribe_agent({ taskId, agent }, { state, actor, actorRole }, say) {
    const cmd = { taskId, agent, actor, actorRole }
    const decision = tasks.decideSubscribe(state.tasks, cmd, (name) => isAgent(state, name))
    if (!decision.ok) return say(decision)
    return say(decision, [{ type: 'task-subscribed', stream: taskStream(taskId), data: decision.data }])
  },

  unsubscribe_agent({ taskId, agent }, { state, actor, actorRole }, say) {
    const decision = tasks.decideUnsubscribe(state.tasks, { taskId, agent, actor, actorRole })
    if (!decision.ok) return say(decision)
    return say(decision, [{ type: 'task-unsubscribed', stream: taskStream(taskId), data: decision.data }])
  },

  comment({ taskId, text }, { state, actor, actorRole = 'user' }, say) {
    if (!taskIn(state, taskId)) return say(UNKNOWN_TASK)
    const data: TaskCommentData = { agent: actor, role: actorRole, text }
    const event = { type: 'task-comment', stream: taskStream(taskId), data } as const
    return say({ ok: true, hearers: readersOf(state, { id: 0, ts: '', ...event }) }, [event])
  },

  memorize({ text, taskId }, { state, actor: agent, actorRole: role = 'user' }, say) {
    if (taskId !== undefined && !taskIn(state, taskId)) return say(UNKNOWN_TASK)
    const decision = knowledge.admitMemory({ agent, role, text, ...(taskId !== undefined && { taskId }) })
    if (!decision.ok) throw new Error('`check` let a memory without a text through.')
    return say({ ok: true }, [{ type: 'memory', stream: MEMORY_STREAM, data: decision.data }])
  },

  send({ to: given, text, taskId, files }, { state, actor: from, outside }, say) {
    const refusal = commands.refuseSend(
      { from, to: given, taskId, files },
      {
        orchestrator: orchestratorOf(state),
        taskExists: (id) => taskIn(state, id) !== undefined,
        isKnown: (name) => roleOf(state, name) !== undefined,
        takesFiles: (name) => hasMailbox(state, name) || outside.takesFiles(name),
        isFile: outside.isFile,
      },
    )
    if (refusal) return say({ ok: false, refusal })
    // Without an orchestrator it was refused.
    const to = (given ?? orchestratorOf(state)) as AgentName
    const then = (event: NewEvent, isSent: boolean) =>
      say(isSent ? { ok: true } : { ok: false, refusal: { kind: 'not-connected', name: to } }, [event])
    return send(state, { from, to, text, taskId, attachments: files }, then, outside.peerDescription)
  },

  get_task({ taskId, messages, before }, { state, outside }, say) {
    const task = taskIn(state, taskId)
    if (!task) return say(UNKNOWN_TASK)
    const log = logUpTo(state, outside).filter(({ stream }) => stream === taskStream(taskId))
    const { playbook: id } = task
    const about = {
      playbook: id === undefined ? id : (playbooks.includeFor(state.playbooks, id) ?? { id, missing: true as const }),
      subscribers: tasks.subscribersOf(state.tasks, taskId),
      comments: commentsIn(log),
      messages: messages ? messagesIn(log) : undefined,
    }
    return show(commands.getTask(task, about, before))
  },

  list_tasks(fields, { state, outside }, say) {
    const { owner } = fields
    if (owner !== undefined && !isAgent(state, owner)) {
      return say({ ok: false, refusal: { kind: 'not-an-agent', name: owner } })
    }
    const { text, ...data } = commands.listTasks(tasks.all(state.tasks), fields, outside.now)
    return show(data, text)
  },

  search({ query, limit }, { state, outside }, say) {
    if (outside.wiki === undefined) return say({ ok: false, refusal: { kind: 'unread-source', source: 'wiki' } })
    const built = knowledge.buildIndex([...outside.wiki, ...searchDocs(state, outside)])
    if (!built.ok) throw new Error(`Two documents have the id ${built.refusal.id}.`)
    const found = knowledge.search(built.index, query, limit)
    return found.ok ? show(commands.fitSearch(found.result)) : say(found)
  },

  inbox({ view, ids }, of, say) {
    const { state, actor, outside } = of
    if (!hasMailbox(state, actor)) return say(NO_MAILBOX)
    const facts = viewFor(state, actor)
    if (view === 'summary') {
      return showMail(commands.inbox({ summary: mailbox.summaryFor(state.mailbox, actor, facts, outside.now) }), of)
    }
    const { events, missing } = ids
      ? mailbox.select(state.mailbox, actor, ids, facts)
      : { events: mailbox.fetchFor(state.mailbox, actor, facts) }
    const messages = events.map((mail) => messageFor(state, actor, mail).message)
    return showMail(commands.inbox({ messages, missing }), of)
  },

  ack({ messages }, { state, actor }, say) {
    if (!hasMailbox(state, actor)) return say(NO_MAILBOX)
    const ways = state.reached.get(actor)
    const decision = mailbox.applyAck(state.mailbox, actor, messages, (id) => ways?.get(id))
    const remaining = mailOf(state, actor).length - decision.cleared.length
    return {
      ...show(commands.ack(decision, remaining)),
      events: [{ type: 'ack', stream: SYSTEM_STREAM, data: decision.record }],
    }
  },
}

export const run: CoreContract['run'] = (state, call, outside) => runTool(wholeOf(state), call, outside)

function runTool<N extends Tool>(state: Whole, call: Call & { tool: N }, outside: Outside): Done | HandOver<Done> {
  const { tool, given, caller, asText } = call
  const role = caller === undefined ? undefined : roleOf(state, caller)
  const checked = commands.check(tool, given, { role, asText })
  if (!checked.ok) return { events: [], answer: checked }
  const { fields } = checked
  const of = { state, outside, caller, actor: caller ?? 'api', actorRole: role }
  const say: Say<N> = (result, events = []) => {
    const { taskId } = fields as { taskId?: number }
    const text = commands.textFor(tool, fields, result, factsFor(of, taskId))
    return { events, answer: result.ok ? { ok: true, text } : { ok: false, text, refusal: result.refusal.kind } }
  }
  return TOOLS[tool](fields, of, say)
}
