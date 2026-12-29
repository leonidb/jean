/** Routing conformance: where a message goes, and what is recorded of it. */

import { describe, expect, test } from 'bun:test'
import { routing } from '../routing/index.ts'
import type { RoutingFacts, SendCommand } from './routing.ts'

const SENSEI = 'sensei'
const BUILDER = 'builder'
const SHOP = 'shop'

const toBuilder: SendCommand = { from: SENSEI, to: BUILDER, text: 'Go on.' }
const known: RoutingFacts = { orchestrator: SENSEI, liveRole: undefined, isDojoAgentEver: true }
const unknown: RoutingFacts = { ...known, isDojoAgentEver: false }

describe('the stream it is recorded on', () => {
  const stream = (from: string, to: string, taskId?: number, seat: string | undefined = SENSEI) =>
    routing.streamFor({ from, to, ...(taskId !== undefined && { taskId }) }, seat)

  test("the task it names, else the recipient's, or the speaker's if it goes to the sensei", () => {
    expect(stream(SENSEI, BUILDER, 12)).toBe('task-12')
    expect(stream(BUILDER, SENSEI, 12)).toBe('task-12')
    expect(stream(SENSEI, BUILDER)).toBe('agent-builder')
    expect(stream(BUILDER, SENSEI)).toBe('agent-builder')
    expect(stream('chat', SENSEI)).toBe('agent-chat')
    // A conversation with the sensei stays together, whatever the sensei is called.
    expect(stream(BUILDER, 'boss', undefined, 'boss')).toBe('agent-builder')
  })

  test("a reserved name has none, so what it writes to the sensei is on the sensei's", () => {
    for (const from of ['cli', 'api', 'infra']) expect(stream(from, SENSEI), from).toBe('agent-sensei')
  })

  test('the decision uses it', () => {
    expect(routing.decideSend({ ...toBuilder, taskId: 12 }, known).stream).toBe('task-12')
    expect(routing.decideSend({ from: BUILDER, to: SENSEI, text: 'Done?' }, known).stream).toBe('agent-builder')
  })

  test("what another dojo writes is on no task, since the number is one of that dojo's", () => {
    const from = { from: SHOP, to: SENSEI, text: 'Ready.', taskId: 12 }
    expect(routing.decideSend(from, { ...known, senderPeerDescription: 'the shop' }).stream).toBe('agent-shop')
  })
})

describe('mailbox or handed over', () => {
  const route = (liveRole: RoutingFacts['liveRole'], isDojoAgentEver: boolean) =>
    routing.decideSend(toBuilder, { orchestrator: SENSEI, liveRole, isDojoAgentEver }).route

  test('an agent of the dojo has a mailbox, also while it is away', () => {
    expect([route('worker', true), route('sensei', true), route(undefined, true)]).toEqual(['queue', 'queue', 'queue'])
    // It is connected, so it is one, whatever the record says.
    expect(route('worker', false)).toBe('queue')
  })

  test('a chat, another dojo and an unknown name have none', () => {
    expect([route('user', false), route('peer', false), route(undefined, false)]).toEqual([
      'adapter',
      'adapter',
      'adapter',
    ])
    // A name that is connected as a chat now, and was an agent once.
    expect(route('user', true)).toBe('adapter')
  })

  test('mail for a mailbox is marked as such, and nobody is warned', () => {
    const decision = routing.decideSend(toBuilder, known)
    expect(decision).toEqual({
      route: 'queue',
      stream: 'agent-builder',
      data: { agent: BUILDER, from: SENSEI, text: 'Go on.', queued: true },
    })
  })

  test("what is handed over says whether it arrived, and the sender hears if it didn't", () => {
    const decision = routing.decideSend(toBuilder, unknown)
    if (decision.route !== 'adapter') throw new Error('an unknown name has no mailbox')
    expect(decision.data(false)).toEqual({ agent: BUILDER, from: SENSEI, text: 'Go on.', delivered: false })
    expect(decision.data(true)).toMatchObject({ delivered: true })
    expect(decision.undeliveredNotice(false)).toBeTruthy()
    expect(decision.undeliveredNotice(true)).toBeUndefined()
  })
})

describe('what is recorded of the message', () => {
  /** On both routes. */
  const recorded = (cmd: Partial<SendCommand>, facts: Partial<RoutingFacts> = {}) =>
    [known, unknown].map((base) => {
      const decision = routing.decideSend({ ...toBuilder, ...cmd }, { ...base, ...facts })
      return decision.route === 'queue' ? decision.data : decision.data(true)
    })

  test('its files, and from a chat when it was sent and its number there', () => {
    const extra = { sentAt: '2026-03-04T10:42:15.120Z', sourceId: '77', attachments: ['/tmp/login.png'] }
    for (const data of recorded(extra)) expect(data).toMatchObject(extra)
    for (const data of recorded({ attachments: [] })) {
      expect(Object.keys(data).filter((key) => key in extra)).toEqual([])
    }
  })

  test('another dojo by the description that this one has of it', () => {
    for (const data of recorded({ from: SHOP }, { senderPeerDescription: 'the shop' })) {
      expect(data).toMatchObject({ from: SHOP, senderRole: 'peer', peerDescription: 'the shop' })
    }
    for (const data of recorded({})) expect(data.senderRole).toBeUndefined()
  })
})
