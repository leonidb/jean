/** The domain's modules as one piece (`contracts/core.ts`). */

import { agents } from '../agents/index.ts'
import type { CoreContract, NewEvent } from '../contracts/core.ts'
import type { AgentNotifyFacts } from '../contracts/notifier.ts'
import type { SupervisedAgentFacts, SupervisorEffect } from '../contracts/supervisor.ts'
import { type AgentName, agentStream, SYSTEM_STREAM, type Time, taskStream } from '../contracts/vocabulary.ts'
import { mailbox } from '../mailbox/index.ts'
import { messages } from '../messages/index.ts'
import { notifier } from '../notifier/index.ts'
import { playbooks } from '../playbooks/index.ts'
import { supervisor } from '../supervisor/index.ts'
import { tasks } from '../tasks/index.ts'
import { triggers } from '../triggers/index.ts'
import { run } from './run.ts'
import {
  fold,
  hasMailbox,
  isConnected,
  mailOf,
  orchestratorOf,
  reach,
  roleOf,
  send,
  stateOf,
  viewFor,
  type Whole,
  wholeOf,
} from './state.ts'

// ── What the notifier and the supervisor need ────────────────────

function notifyFacts(state: Whole, name: AgentName): AgentNotifyFacts {
  const view = viewFor(state, name)
  const { blocking } = mailbox.countsFor(state.mailbox, name, view)
  return {
    name,
    pendingIds: mailOf(state, name),
    // The human's come first.
    blockingIds: mailbox
      .fetchFor(state.mailbox, name, view)
      .slice(0, blocking)
      .map(({ event }) => event.id),
    lastActivityAt: state.seen.get(name)?.calledAt,
  }
}

const inMs = (time: Time | undefined): number | undefined => (time === undefined ? undefined : Date.parse(time))

function supervisedFacts(state: Whole, name: AgentName): SupervisedAgentFacts[] {
  const role = roleOf(state, name)
  if (role === undefined) return []
  const { connectedAt, calledAt } = state.seen.get(name) ?? {}
  const { newestStallingClaim, ...load } = tasks.supervisionLoadOf(state.tasks, name)
  const report = supervisor.openReportOf(state.supervisor, name)
  return [
    {
      name,
      role,
      connected: isConnected(state, name),
      lastActivityAt: calledAt ?? connectedAt ?? state.startedAt,
      newestClaimAt: inMs(newestStallingClaim),
      lastAskedAt: supervisor.lastAskedOf(state.supervisor, name),
      ...load,
      openReport: report && {
        status: report.status,
        calledSince: calledAt !== undefined && calledAt >= report.atMs,
      },
    },
  ]
}

const wholeMinutes = (ms: number): number => Math.floor(ms / 60_000)

function eventFor(effect: SupervisorEffect): NewEvent {
  switch (effect.kind) {
    case 'remind': {
      const { to, taskIds } = effect
      return { type: 'task-reminder', stream: SYSTEM_STREAM, data: { to, taskIds, queued: true } }
    }
    case 'due': {
      const waitingUntil = new Date(effect.waitingUntilMs).toISOString()
      return { type: 'task-due', stream: taskStream(effect.taskId), data: { waitingUntil } }
    }
    case 'probe': {
      const { agent, probeKind } = effect
      const taskIds = probeKind === 'stuck' ? { taskIds: effect.engagedTaskIds } : {}
      const data = { agent, probeKind, quietMinutes: wholeMinutes(effect.quietMs), ...taskIds, queued: true } as const
      return { type: 'agent-probe', stream: SYSTEM_STREAM, data }
    }
    case 'report': {
      const { subject: agent, status } = effect
      const quiet =
        status === 'recovered' ? {} : { quietMinutes: wholeMinutes(effect.quietMs), taskIds: effect.engagedTaskIds }
      return { type: 'worker-status', stream: SYSTEM_STREAM, data: { agent, status, ...quiet, queued: true } }
    }
  }
}

// ── The contract ─────────────────────────────────────────────────

export const core: CoreContract = {
  initial(config, now) {
    const valid = notifier.validateConfig(config.notifier)
    if (!valid.ok) throw new Error(`The config for announcements is invalid: ${valid.refusal.kind}.`)
    return stateOf({
      config,
      startedAt: now,
      after: 0,
      agents: agents.initial(),
      tasks: tasks.initial(),
      mailbox: mailbox.initial(),
      triggers: triggers.initial(),
      playbooks: playbooks.initial(),
      notifier: notifier.initial(),
      supervisor: supervisor.initial(),
      seen: new Map(),
      reached: new Map(),
    })
  },

  fold: (state, event) => stateOf(fold(wholeOf(state), event)),
  partsOf: wholeOf,
  after: (state) => wholeOf(state).after,

  connect(state, { name, role, sessionId }, verdict, now) {
    const whole = wholeOf(state)
    const stream = agentStream(name)
    const isNew = verdict === 'admit' && { queued: true as const }
    const data = { agent: name, role, idle: true, ...(sessionId !== undefined && { sessionId }), ...isNew }
    const events: NewEvent[] = [{ type: 'register', stream, data }]
    const hasGreeting = mailbox.mailboxOf(whole.mailbox, name).some(({ type }) => type === 'greet')
    if (notifier.greetOnRegistration({ name, role, hasGreeting })) {
      events.push({ type: 'greet', stream, data: { agent: name, queued: true } })
    }
    // What the old session was told is forgotten when the `register` is folded.
    const seen = new Map(whole.seen).set(name, { liveRole: role, connectedAt: now })
    return { next: stateOf({ ...whole, seen }), events }
  },

  disconnect(state, name) {
    const whole = wholeOf(state)
    if (!isConnected(whole, name)) return { next: state, events: [] }
    const seen = new Map(whole.seen).set(name, { ...whole.seen.get(name), liveRole: undefined })
    const event: NewEvent = { type: 'disconnect', stream: agentStream(name), data: { agent: name } }
    return { next: stateOf({ ...whole, seen }), events: [event] }
  },

  called(state, agent, now) {
    const whole = wholeOf(state)
    const seen = new Map(whole.seen).set(agent, { ...whole.seen.get(agent), calledAt: now })
    return stateOf({ ...whole, seen })
  },

  run,

  answered(state, agent, ids = []) {
    const whole = reach(wholeOf(state), agent, ids, 'fetch')
    const inboxLine = messages.lineFor(mailbox.countsFor(whole.mailbox, agent, viewFor(whole, agent)))
    if (inboxLine === undefined) return { next: stateOf(whole) }
    const told = mailOf(whole, agent)
    const outcome = { kind: 'carried', agent, ids: told, via: 'piggyback' } as const
    const next = { ...whole, notifier: notifier.applyOutcome(whole.notifier, outcome) }
    return { next: stateOf(reach(next, agent, told, 'piggyback')), inboxLine }
  },

  send: (state, cmd, peerDescription) => send(wholeOf(state), cmd, (event) => ({ events: [event] }), peerDescription),

  announce(state, now) {
    const whole = wholeOf(state)
    const names = [...whole.seen.keys()].filter((name) => isConnected(whole, name) && hasMailbox(whole, name))
    const view = { now, agents: names.map((name) => notifyFacts(whole, name)) }
    const { next, effects } = notifier.decide(whole.notifier, view, whole.config.notifier)
    return {
      next: stateOf({ ...whole, notifier: next }),
      announcements: effects.map((effect) => ({
        to: effect.to,
        ids: effect.ids,
        text: messages.announcementFor(effect),
      })),
    }
  },

  announced(state, { to: agent, ids }, accepted) {
    const whole = wholeOf(state)
    const outcome = { kind: 'announced', agent, ids, accepted } as const
    const next = { ...whole, notifier: notifier.applyOutcome(whole.notifier, outcome) }
    return stateOf(accepted ? reach(next, agent, ids, 'wake') : next)
  },

  supervise(state, now) {
    const whole = wholeOf(state)
    const orchestrator = orchestratorOf(whole)
    const all = tasks.all(whole.tasks)
    const lastList = supervisor.lastListOf(whole.supervisor)
    const unread = orchestrator === undefined ? [] : mailOf(whole, orchestrator)
    const names = new Set([...whole.seen.keys(), ...all.flatMap(({ owner }) => owner ?? [])])
    const effects = supervisor.decide(
      {
        now,
        orchestrator,
        tasks: all.map(({ id, status, owner, lastEventAt, waitingUntil, waitingUntilReported }) => ({
          id,
          status,
          owner,
          lastEventAtMs: Date.parse(lastEventAt),
          waitingUntilMs: waitingUntilReported ? undefined : inMs(waitingUntil),
        })),
        agents: [...names].flatMap((name) => supervisedFacts(whole, name)),
        lastListAtMs: lastList?.atMs,
        listUnread: lastList !== undefined && unread.includes(lastList.eventId),
      },
      whole.config.supervisor,
    )
    return effects.map(eventFor)
  },
}
