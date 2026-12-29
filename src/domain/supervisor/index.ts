/** The daily list, the time of a waiting task, and agents that go quiet (`contracts/supervisor.ts`). */

import type {
  SupervisedAgentFacts,
  SupervisedTaskFacts,
  SupervisorConfig,
  SupervisorContract,
  SupervisorEffect,
  SupervisorState,
  SupervisorView,
} from '../contracts/supervisor.ts'
import type { AgentName } from '../contracts/vocabulary.ts'

// ── What the log says ────────────────────────────────────────────

type Written = {
  readonly lastList?: { readonly eventId: number; readonly atMs: number }
  readonly askedAtMs: ReadonlyMap<AgentName, number>
  readonly openReports: ReadonlyMap<AgentName, { readonly status: 'up-but-stuck' | 'down'; readonly atMs: number }>
}

const writtenIn = (state: SupervisorState): Written => state as unknown as Written
const stateOf = (written: Written): SupervisorState => written as unknown as SupervisorState

const fold: SupervisorContract['fold'] = (state, event) => {
  const written = writtenIn(state)
  const atMs = Date.parse(event.ts)
  const { agent, status, taskIds } = (event.data ?? {}) as { agent?: AgentName; status?: string; taskIds?: unknown }

  // Without the numbers it is an old one, about a single task.
  if (event.type === 'task-reminder') {
    return Array.isArray(taskIds) ? stateOf({ ...written, lastList: { eventId: event.id, atMs } }) : state
  }
  if (agent === undefined) return state
  if (event.type === 'agent-probe') {
    return stateOf({ ...written, askedAtMs: new Map(written.askedAtMs).set(agent, atMs) })
  }
  if (event.type !== 'worker-status' && event.type !== 'register') return state
  const openReports = new Map(written.openReports)
  if (status === 'up-but-stuck' || status === 'down') openReports.set(agent, { status, atMs })
  else openReports.delete(agent)
  return stateOf({ ...written, openReports })
}

// ── Tasks ────────────────────────────────────────────────────────

function belongsOnList(task: SupervisedTaskFacts, now: number, { dailyReminderMs }: SupervisorConfig): boolean {
  const { status, owner, lastEventAtMs, waitingUntilMs } = task
  if (status === 'done' || status === 'cancelled') return false
  if (status === 'todo' && owner === undefined) return false
  return waitingUntilMs === undefined && now - lastEventAtMs >= dailyReminderMs
}

function aboutTasks(to: AgentName, view: SupervisorView, config: SupervisorConfig): SupervisorEffect[] {
  const { now, tasks, listUnread, lastListAtMs = Number.NEGATIVE_INFINITY } = view
  const effects: SupervisorEffect[] = []
  const taskIds = tasks.filter((task) => belongsOnList(task, now, config)).map(({ id }) => id)
  const isTimeForList = !listUnread && now - lastListAtMs >= config.dailyReminderMs
  if (isTimeForList && taskIds.length > 0) effects.push({ kind: 'remind', to, taskIds })
  for (const { id: taskId, waitingUntilMs } of tasks) {
    if (waitingUntilMs !== undefined && waitingUntilMs <= now) effects.push({ kind: 'due', to, taskId, waitingUntilMs })
  }
  return effects
}

// ── Agents ───────────────────────────────────────────────────────

function aboutAgent(
  agent: SupervisedAgentFacts,
  { now, orchestrator }: SupervisorView,
  config: SupervisorConfig,
): SupervisorEffect | undefined {
  const { name, connected, engagedTaskIds, openReport, lastAskedAt } = agent
  const starts = [agent.lastActivityAt, agent.newestClaimAt].filter((at) => at !== undefined)
  if (starts.length === 0) return undefined
  const quietSince = Math.max(...starts)
  const quietMs = now - quietSince
  const wasAsked = lastAskedAt !== undefined && lastAskedAt > quietSince
  const canBeAsked = connected && !wasAsked
  const isEngaged = engagedTaskIds.length > 0
  const question: SupervisorEffect = { kind: 'probe', probeKind: 'stuck', agent: name, quietMs, engagedTaskIds }

  if (name === orchestrator) {
    return isEngaged && canBeAsked && quietMs >= config.senseiReminderMs ? question : undefined
  }
  if (agent.role !== 'worker') return undefined

  if (openReport) {
    // After `down` its `register` says that it is back.
    const isBack = openReport.status === 'up-but-stuck' && openReport.calledSince
    if (!isBack || orchestrator === undefined) return undefined
    return { kind: 'report', to: orchestrator, subject: name, status: 'recovered' }
  }
  if (!isEngaged) {
    const isIdle = !agent.holdsUndone && canBeAsked && quietMs >= config.idlePingAfterMs
    return isIdle ? { kind: 'probe', probeKind: 'idle', agent: name, quietMs } : undefined
  }
  if (canBeAsked) return quietMs >= config.stuckAfterMs ? question : undefined
  const isOverdue = wasAsked
    ? now - lastAskedAt >= config.probeTimeoutMs
    : quietMs >= config.stuckAfterMs + config.probeTimeoutMs
  if (!isOverdue || orchestrator === undefined) return undefined
  const status = connected ? 'up-but-stuck' : 'down'
  return { kind: 'report', to: orchestrator, subject: name, status, quietMs, engagedTaskIds }
}

export const supervisor: SupervisorContract = {
  initial: () => stateOf({ askedAtMs: new Map(), openReports: new Map() }),
  fold,
  lastListOf: (state) => writtenIn(state).lastList,
  lastAskedOf: (state, agent) => writtenIn(state).askedAtMs.get(agent),
  openReportOf: (state, agent) => writtenIn(state).openReports.get(agent),
  decide: (view, config) => [
    ...(view.orchestrator === undefined ? [] : aboutTasks(view.orchestrator, view, config)),
    ...view.agents.flatMap((agent) => aboutAgent(agent, view, config) ?? []),
  ],
}
