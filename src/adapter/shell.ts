/** What an address has to do with: the server's side of one call. */

import type { Fields } from '../domain/commands/fields.ts'
import { commands } from '../domain/commands/index.ts'
import type { AnswerFacts, Results } from '../domain/contracts/commands.ts'
import type { Answer, Call, NewEvent, Parts } from '../domain/contracts/core.ts'
import type { Trigger } from '../domain/contracts/triggers.ts'
import type { AgentName, StoredEvent } from '../domain/contracts/vocabulary.ts'
import type { ReadOpts } from '../es/index.ts'
import type { Session } from './sessions.ts'

/** `status`, if the refusal alone doesn't say it (`contracts/http.ts`). */
export type Reply =
  | { ok: true; text?: string; data?: object }
  | { ok: false; text: string; refusal?: string; status?: number }

/** One call that has its turn: nothing else changes the state until it is answered. */
export type Shell = {
  parts: () => Parts
  sessions: ReadonlyMap<AgentName, Session>
  isAgent: (name: AgentName) => boolean
  readLog: (opts?: ReadOpts) => Promise<readonly StoredEvent[]>
  /** Appends them in their order, each folded as soon as it is in the log. */
  write: (events: readonly NewEvent[]) => Promise<void>
  /** `writer`: the dojo on record that wrote it, if it was one. */
  runTool: (call: Call, writer?: { peerDescription: string }) => Promise<Answer>
  /** Only for a headless one. It goes on after the call. */
  startRun: (trigger: Trigger) => Promise<void>
}

type Fixed = {
  /** What stands in the place of `<id>`. */
  id: string
  caller: AgentName | undefined
}

type Answering<F> = (fields: F, fixed: Fixed) => Reply | Promise<Reply>

export type Address = { fields: Fields | 'unchecked'; answer: Answering<Record<string, unknown>> }
/** By method and path: "POST /triggers/<id>/fire". */
export type Addresses = Readonly<Record<string, Address>>

/** `F` is what the check of `fields` lets through. */
export const address = <F extends object = Record<string, unknown>>(
  fields: Fields | 'unchecked',
  answer: Answering<F>,
): Address => ({ fields, answer: answer as Address['answer'] })

// ── Refusals that a tool has too, in its words ───────────────────

const NO_FACTS: AnswerFacts = {
  now: 0,
  caller: undefined,
  orchestrator: undefined,
  roleOf: () => undefined,
  playbooks: [],
}

export function noTask(taskId: number): Reply {
  const refused: Results['get_task'] = { ok: false, refusal: { kind: 'unknown-task' } }
  return { ok: false, text: commands.textFor('get_task', { taskId }, refused, NO_FACTS), refusal: refused.refusal.kind }
}

export function noAgent(name: AgentName): Reply {
  const refused: Results['list_tasks'] = { ok: false, refusal: { kind: 'not-an-agent', name } }
  return { ok: false, text: commands.textFor('list_tasks', {}, refused, NO_FACTS), refusal: refused.refusal.kind }
}

export function noPlaybook(playbook: string, playbooks: readonly string[]): Reply {
  const refused = { ok: false, refusal: { kind: 'unknown-playbook', playbook } } as const
  const text = commands.textFor('create_task', { title: '', playbook }, refused, { ...NO_FACTS, playbooks })
  return { ok: false, text, refusal: refused.refusal.kind }
}
