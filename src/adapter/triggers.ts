/** The addresses of the triggers, and why one can't be as somebody wants it. */

import { Cron } from 'croner'
import { type Fields, may, must, noSuchField } from '../domain/commands/fields.ts'
import { NUMBER, OBJECT, oneOf, TEXT, TIME } from '../domain/commands/kinds.ts'
import type { CreateTriggerCommand, TriggerRefusal } from '../domain/contracts/triggers.ts'
import { TRIGGERS_STREAM } from '../domain/contracts/vocabulary.ts'
import { triggers } from '../domain/triggers/index.ts'
import { list } from '../domain/words.ts'
import { ROLE_NAMES } from './sessions.ts'
import { type Addresses, address, type Reply, type Shell } from './shell.ts'

const NEW: Fields = {
  id: may(TEXT),
  agent: must(TEXT),
  prompt: must(TEXT),
  cron: may(TEXT),
  at: may(TEXT),
  kind: may(oneOf('agent', 'headless')),
  model: may(TEXT),
  retries: may(NUMBER),
  metadata: may(OBJECT),
}

function isValidCron(cron: string): boolean {
  try {
    new Cron(cron)
    return true
  } catch {
    return false
  }
}

function whyNot(refusal: TriggerRefusal, path: string): string {
  switch (refusal.kind) {
    case 'missing-agent-or-prompt':
      return 'A trigger needs `agent` and `prompt`.'
    case 'no-schedule':
      return 'A trigger needs `cron` or `at`.'
    case 'both-schedules':
      return 'A trigger has `cron` or `at`, not both.'
    case 'invalid-cron':
      return '`cron` is a schedule, such as "0 8 * * 1-5".'
    case 'invalid-at':
      return TIME.wrong('at')
    case 'invalid-kind':
      return oneOf('agent', 'headless').wrong('kind')
    case 'model-on-agent-trigger':
      return '`model` goes only with `headless`.'
    case 'retries-on-agent-trigger':
      return '`retries` goes only with `headless`.'
    case 'invalid-retries':
      return '`retries` is a whole number from 0 to 10.'
    case 'invalid-role-for-headless':
      return `With \`headless\`, \`agent\` is the role to run as: ${list(refusal.valid, 'or')}.`
    case 'duplicate-id':
      return `There is a trigger ${refusal.id} already.`
    case 'unknown-trigger':
      return `There is no trigger ${refusal.id}.`
    case 'schedule-immutable':
      return 'A trigger keeps its schedule. Remove it and create a new one.'
    case 'unknown-fields':
      return noSuchField(path, refusal.fields[0] ?? '', ['agent', 'prompt', 'status', 'metadata'])
    case 'invalid-status':
      return oneOf('active', 'disabled').wrong('status')
    case 'invalid-metadata':
      return OBJECT.wrong('metadata')
  }
}

export function triggerAddresses({ parts, write, startRun }: Shell): Addresses {
  const state = () => parts().triggers

  const refused = (refusal: TriggerRefusal, path = '/triggers'): Reply => ({
    ok: false,
    text: whyNot(refusal, path),
    refusal: refusal.kind,
    // The others say that the call itself is wrong.
    ...(refusal.kind !== 'duplicate-id' && refusal.kind !== 'unknown-trigger' && { status: 400 }),
  })
  const unknown = (id: string): Reply => refused({ kind: 'unknown-trigger', id })
  const show = (id: string): Reply => {
    const trigger = triggers.triggerOf(state(), id)
    return trigger === undefined ? unknown(id) : { ok: true, data: trigger }
  }

  return {
    'GET /triggers': address({}, () => ({ ok: true, data: { triggers: triggers.all(state()) } })),
    'GET /triggers/<id>': address({}, (_, { id }) => show(id)),

    'POST /triggers': address(NEW, async (given, { caller }) => {
      const fields = given as Omit<CreateTriggerCommand, 'id' | 'actor'> & { id?: string }
      const { id = crypto.randomUUID().slice(0, 8) } = fields
      const facts = { isValidCron, validRoles: ROLE_NAMES }
      const decision = triggers.decideCreate(state(), { ...fields, id, actor: caller ?? 'api' }, facts)
      if (!decision.ok) return refused(decision.refusal)
      await write([{ type: 'trigger-created', stream: TRIGGERS_STREAM, data: decision.data }])
      return show(id)
    }),

    'POST /triggers/<id>/fire': address({}, async (_, { id }) => {
      const trigger = triggers.triggerOf(state(), id)
      if (trigger === undefined) return unknown(id)
      await write([{ type: 'trigger-fired', stream: TRIGGERS_STREAM, data: triggers.fireData(trigger) }])
      void startRun(trigger)
      return { ok: true, text: `Fired trigger ${id}.` }
    }),

    // The decision names the fields that it doesn't know.
    'PATCH /triggers/<id>': address('unchecked', async (fields, { id }) => {
      const decision = triggers.decideUpdate(state(), { id, fields })
      if (!decision.ok) return refused(decision.refusal, `/triggers/${id}`)
      await write([{ type: 'trigger-updated', stream: TRIGGERS_STREAM, data: decision.data }])
      return show(id)
    }),

    'DELETE /triggers/<id>': address({}, async (_, { id }) => {
      const decision = triggers.decideRemove(state(), id)
      if (!decision.ok) return refused(decision.refusal)
      await write([{ type: 'trigger-removed', stream: TRIGGERS_STREAM, data: decision.data }])
      return { ok: true, text: `Removed trigger ${id}.` }
    }),
  }
}
