/** The addresses that no tool has (`contracts/http.ts`), without the triggers. */

import { may, must, readFields } from '../domain/commands/fields.ts'
import { type Kind, NUMBER, PATHS, TEXT, YES_OR_NO } from '../domain/commands/kinds.ts'
import type { AgentRow, HttpSend, RecentMemories } from '../domain/contracts/http.ts'
import {
  agentFromStream,
  MEMORY_STREAM,
  type MemoryData,
  type PermissionRequestData,
  type StoredEvent,
  SYSTEM_STREAM,
  taskIdFromStream,
  taskStream,
  type WikiConsolidatedData,
} from '../domain/contracts/vocabulary.ts'
import { mailbox } from '../domain/mailbox/index.ts'
import { playbooks } from '../domain/playbooks/index.ts'
import { tasks } from '../domain/tasks/index.ts'
import { triggers } from '../domain/triggers/index.ts'
import { consolidatedThrough } from './corpus.ts'
import type { Session } from './sessions.ts'
import { type Addresses, address, noAgent, noPlaybook, noTask, type Reply, type Shell } from './shell.ts'

/** What only the server itself knows. */
export type Facts = {
  /** Which dojo's server this is. */
  identity: () => { name: string; dataDir: string; pid: number; port: number }
  bridgeStatus: () => unknown
  /** Undefined for whoever isn't the bridge, or isn't another dojo. */
  bridgeTransport: (name: string) => unknown
  peerReach: (name: string) => { reachable: boolean } | undefined
  peerDescriptionOf: (name: string) => string | undefined
}

/** An older Jean writes a task's number as text: "012". */
const NUMBER_OR_TEXT: Kind = {
  ...NUMBER,
  read: (given) => NUMBER.read(typeof given === 'string' ? NUMBER.fromText?.(given) : given),
}
const TEXTS: Kind = {
  schema: { type: 'array', items: { type: 'string' } },
  read: (given) => (Array.isArray(given) && given.every((text) => typeof text === 'string') ? given : undefined),
  wrong: (field) => `\`${field}\` is a list of texts.`,
}

const SEND = { from: must(TEXT), to: must(TEXT), text: must(TEXT), taskId: may(NUMBER_OR_TEXT), files: may(PATHS) }
const HISTORY = {
  taskId: may(NUMBER),
  stream: may(TEXT),
  last: may(NUMBER),
  raw: may(YES_OR_NO),
  diagnostics: may(YES_OR_NO),
}
const REPORT = {
  pagesCreated: may(NUMBER),
  pagesUpdated: may(NUMBER),
  corrections: may(NUMBER),
  tasksDistilled: may(NUMBER),
  eventsProcessed: may(NUMBER),
  rawFilesProcessed: may(NUMBER),
  anomalies: may(TEXTS),
}

const newest = <T>(all: readonly T[], most: number = all.length): readonly T[] =>
  all.slice(Math.max(0, all.length - most))

/** An event as a person reads it: whom or what it is about stands beside it. */
function readable({ id, type, ts, stream, data }: StoredEvent) {
  const { agent = agentFromStream(stream) } = Object(data) as { agent?: unknown }
  return { id, type, ts, taskId: taskIdFromStream(stream), agent, data }
}

export function addresses(shell: Shell, facts: Facts): Addresses {
  const { parts, sessions, isAgent, readLog, write, runTool } = shell

  function rowOf({ name, role, calledAt }: Session): AgentRow {
    const peer = facts.peerReach(name)
    return {
      name,
      role,
      ...(calledAt !== undefined && { lastCallAt: new Date(calledAt).toISOString() }),
      openTasks: tasks.supervisionLoadOf(parts().tasks, name).engagedTaskIds.length,
      pending: mailbox.mailboxOf(parts().mailbox, name).length,
      transport: facts.bridgeTransport(name),
      ...(peer && { peer: { reachable: peer.reachable } }),
    }
  }

  async function send(given: Record<string, unknown>): Promise<Reply> {
    const peerDescription = facts.peerDescriptionOf(String(given.from))
    const { taskId: _, ...withoutTask } = given
    const fields = readFields('/send', SEND, peerDescription === undefined ? given : withoutTask)
    if (typeof fields === 'string') return { ok: false, text: fields }
    const { from, taskId, ...message } = fields as HttpSend
    const isHere = taskId !== undefined && tasks.taskOf(parts().tasks, taskId) !== undefined
    return runTool(
      { tool: 'send', given: { ...message, ...(isHere && { taskId }) }, caller: from },
      peerDescription === undefined ? undefined : { peerDescription },
    )
  }

  return {
    'GET /': address({}, () => ({ ok: true, data: facts.identity() })),

    'GET /status': address({}, () => {
      const all = [...sessions.values()]
      const sensei = all.find(({ role }) => role === 'sensei')
      const data = {
        ...facts.identity(),
        agents: all.map(({ name, role }) => ({ name, role })),
        sensei: { connected: sensei !== undefined, name: sensei?.name },
        pendingEvents: new Set(mailbox.pendingPairs(parts().mailbox).map(({ eventId }) => eventId)).size,
        activeTriggers: triggers.all(parts().triggers).filter(({ status }) => status === 'active').length,
        bridge: facts.bridgeStatus(),
      }
      return { ok: true, data }
    }),

    'GET /agents': address({}, () => ({ ok: true, data: { agents: [...sessions.values()].map(rowOf) } })),
    'GET /board': address({}, () => ({ ok: true, data: { tasks: tasks.all(parts().tasks) } })),

    'GET /history': address<{ taskId?: number; stream?: string; last?: number; raw?: boolean; diagnostics?: boolean }>(
      HISTORY,
      async ({ taskId, stream, last, raw = false, diagnostics = false }) => {
        if (taskId !== undefined && !tasks.taskOf(parts().tasks, taskId)) return noTask(taskId)
        const events = (await readLog(stream === undefined ? {} : { stream })).filter(
          (event) =>
            (taskId === undefined || event.stream === taskStream(taskId)) &&
            (diagnostics || event.type !== 'permission-request'),
        )
        return { ok: true, data: { events: raw ? newest(events, last) : newest(events, last).map(readable) } }
      },
    ),

    'GET /playbooks': address({}, () => ({ ok: true, data: { playbooks: playbooks.all(parts().playbooks) } })),
    'GET /playbooks/<id>': address({}, (_, { id }) => {
      const state = parts().playbooks
      const playbook = playbooks.playbookOf(state, id)
      if (playbook) return { ok: true, data: playbook }
      return noPlaybook(
        id,
        playbooks.all(state).map((one) => one.id),
      )
    }),

    'GET /permissions': address<{ agent?: string }>({ agent: may(TEXT) }, async ({ agent }) => {
      if (agent !== undefined && !isAgent(agent)) return noAgent(agent)
      const permissions: Record<string, Record<string, { count: number; samples: unknown[] }>> = {}
      for (const { data } of await readLog({ types: ['permission-request'] })) {
        const request = Object(data) as Partial<PermissionRequestData>
        if (typeof request.agent !== 'string' || typeof request.tool !== 'string') continue
        if (agent !== undefined && request.agent !== agent) continue
        permissions[request.agent] ??= {}
        const byTool = permissions[request.agent] as (typeof permissions)[string]
        byTool[request.tool] ??= { count: 0, samples: [] }
        const asked = byTool[request.tool] as { count: number; samples: unknown[] }
        asked.count++
        // Enough to see what it is about.
        if (asked.samples.length < 5) asked.samples.push(request.input ?? {})
      }
      return { ok: true, data: { permissions } }
    }),

    'GET /context/recent': address<{ since?: number; limit?: number }>(
      { since: may(NUMBER), limit: may(NUMBER) },
      async ({ since, limit }) => {
        const lastEventId = await consolidatedThrough(facts.identity().dataDir)
        const memories = await readLog({ stream: MEMORY_STREAM, types: ['memory'], afterId: since ?? lastEventId })
        const data: RecentMemories = {
          cursor: { lastEventId },
          events: newest(memories, limit).map((event) => ({
            id: event.id,
            ts: event.ts,
            ...(event.data as MemoryData),
          })),
        }
        return { ok: true, data }
      },
    ),

    'POST /context/consolidated': address<Omit<WikiConsolidatedData, 'queued'>>(REPORT, async (report) => {
      await write([{ type: 'wiki-consolidated', stream: SYSTEM_STREAM, data: { ...report, queued: true } }])
      return { ok: true, text: 'Recorded. It goes to the sensei.' }
    }),

    // It checks its fields itself: another dojo's `taskId` doesn't count, whatever it is.
    'POST /send': address('unchecked', send),
  }
}
