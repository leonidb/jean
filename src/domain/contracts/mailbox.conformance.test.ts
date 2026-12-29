/** Mailbox conformance: who has what waiting, and what clears it. Recipients come
 *  from a table in the test, so nothing here depends on `resolution`, except the
 *  long run at the end, which puts the two together on purpose. */

import { describe, expect, test } from 'bun:test'
import {
  assertNonCoincident,
  counted,
  createCast,
  createClock,
  createLog,
  createRng,
  replayCheck,
} from '../fixture/index.ts'
import { mailbox } from '../mailbox/index.ts'
import { resolution } from '../resolution/index.ts'
import type { AckPair, MailboxState, ViewFacts } from './mailbox.ts'
import type { AgentName, StoredEvent } from './vocabulary.ts'

const SENSEI = 'sensei'
const BUILDER = 'builder'
const ARCHITECT = 'architect'
const CHAT = 'chat'
const EVERYONE = [SENSEI, BUILDER, ARCHITECT]

const FACTS: ViewFacts = {
  roleOf: (name) => (name === CHAT ? 'user' : name === SENSEI ? 'sensei' : 'worker'),
  // Speech only, as the caller composes it.
  senderOf: (event) => {
    const data = event.data as { agent?: AgentName; from?: AgentName }
    if (event.type === 'send') return data.from === 'infra' ? undefined : data.from
    return event.type === 'task-comment' ? data.agent : undefined
  },
  wordsOf: (event) => {
    const { text } = event.data as { text?: string }
    return { text: `Message ${event.id}.`, ...(text !== undefined && { quote: text }) }
  },
}
const unknownWay = () => undefined

/** A log whose events say themselves who gets them. */
function dojo() {
  const clock = createClock()
  const log = createLog(clock)
  const table = new Map<number, readonly AgentName[]>()
  let state = mailbox.initial()
  const recipientsOf = (event: StoredEvent) => table.get(event.id) ?? []
  const take = (event: StoredEvent, to: readonly AgentName[]) => {
    table.set(event.id, to)
    state = mailbox.fold(state, event, recipientsOf)
    return event
  }
  return {
    clock,
    log,
    recipientsOf,
    state: () => state,
    write: (from: AgentName, to: AgentName, text = 'hello') =>
      take(log.append('send', `agent-${to}`, { agent: to, from, text, queued: true }), [to]),
    comment: (by: AgentName, ...to: AgentName[]) =>
      take(log.append('task-comment', 'task-12', { agent: by, role: 'worker', text: 'noted' }), to),
    other: (kind: string, data: unknown, ...to: AgentName[]) => take(log.appendRaw(kind, 'system', data), to),
    ack: (by: AgentName, ...pairs: AckPair[]) => {
      const decision = mailbox.applyAck(state, by, pairs, unknownWay)
      state = decision.next
      return decision
    },
  }
}

const right = (event: StoredEvent): AckPair => ({ id: event.id, code: mailbox.codeFor(event) })
const wrong = (event: StoredEvent): AckPair => ({ id: event.id, code: 'wrong' })
const waiting = (state: MailboxState, agent: AgentName) => mailbox.mailboxOf(state, agent).map((event) => event.id)
const pending = (state: MailboxState) =>
  mailbox
    .pendingPairs(state)
    .map((pair) => `${pair.recipient} ${pair.eventId}`)
    .sort()

/** The builder has a message and a comment, the architect a message, and the
 *  sensei the same comment and a message. */
function written() {
  const d = dojo()
  const task = d.write(SENSEI, BUILDER)
  const plan = d.write(SENSEI, ARCHITECT)
  const question = d.write(BUILDER, SENSEI)
  const comment = d.comment(ARCHITECT, SENSEI, BUILDER)
  return { ...d, task, plan, question, comment }
}

describe('what is waiting for whom', () => {
  test('an event waits for each of its recipients, in the order of the log', () => {
    const { state, task, plan, question, comment } = written()
    expect(waiting(state(), BUILDER)).toEqual([task.id, comment.id])
    expect(waiting(state(), ARCHITECT)).toEqual([plan.id])
    expect(waiting(state(), SENSEI)).toEqual([question.id, comment.id])
    expect(pending(state())).toEqual(EVERYONE.flatMap((a) => waiting(state(), a).map((id) => `${a} ${id}`)).sort())
  })

  test('an event without recipients waits for nobody, whatever it looks like', () => {
    const d = dojo()
    d.other('send', { agent: BUILDER, from: SENSEI, text: 'an old one', queued: true })
    d.other('something-new', null)
    expect(mailbox.pendingPairs(d.state())).toEqual([])
  })
})

describe('acknowledging', () => {
  test("clears the caller's own, and the message still waits for everybody else", () => {
    const d = written()
    d.ack(SENSEI, right(d.comment))
    expect(waiting(d.state(), SENSEI)).toEqual([d.question.id])
    expect(waiting(d.state(), BUILDER)).toEqual([d.task.id, d.comment.id])
    d.ack(BUILDER, right(d.comment))
    expect(pending(d.state()).filter((pair) => pair.endsWith(` ${d.comment.id}`))).toEqual([])
  })

  test('the right ones count, and each id that cleared nothing is named with the reason', () => {
    const d = written()
    d.ack(BUILDER, right(d.comment))
    const { cleared, notCleared } = d.ack(
      BUILDER,
      wrong(d.comment), // cleared before
      wrong(d.plan), // the architect's
      right(d.plan),
      { id: 999, code: 'x' }, // never existed
      right(d.task),
    )
    expect(cleared).toEqual([{ eventId: d.task.id }])
    expect([...notCleared].sort((a, b) => a.eventId - b.eventId)).toEqual([
      { eventId: d.plan.id, why: 'missing' },
      { eventId: d.comment.id, why: 'missing' },
      { eventId: 999, why: 'missing' },
    ])
    expect(waiting(d.state(), ARCHITECT)).toEqual([d.plan.id])
  })

  test('a wrong code leaves the message waiting, unless the same call has the right one too', () => {
    const d = written()
    expect(d.ack(BUILDER, wrong(d.task), wrong(d.task)).notCleared).toEqual([{ eventId: d.task.id, why: 'wrong-code' }])
    expect(waiting(d.state(), BUILDER)).toContain(d.task.id)
    const both = d.ack(BUILDER, wrong(d.task), right(d.task), right(d.task))
    expect(both.cleared).toEqual([{ eventId: d.task.id }])
    expect(both.notCleared).toEqual([])
  })

  test('a code depends on everything in the event, and on nothing else', () => {
    const { task } = written()
    const code = mailbox.codeFor(task)
    expect(mailbox.codeFor(structuredClone(task))).toBe(code)
    const changed: Partial<StoredEvent>[] = [
      { id: 77 },
      { ts: '2026-03-04T10:42:15.120Z' },
      { type: 'task-comment' },
      { stream: 'agent-tester' },
      { data: { ...(task.data as object), text: 'hallo' } },
    ]
    for (const part of changed) expect(mailbox.codeFor({ ...task, ...part }), Object.keys(part)[0]).not.toBe(code)
  })
})

describe('the record of an acknowledgement', () => {
  test('says who, with what, what it cleared, and how that had reached the agent', () => {
    const { state, task, comment } = written()
    const pairs = [right(task), right(comment), { id: 999, code: 'x' }]
    const { record } = mailbox.applyAck(state(), BUILDER, pairs, (id) => (id === task.id ? 'wake' : undefined))
    expect(record).toEqual({
      caller: BUILDER,
      pairs,
      cleared: [{ eventId: task.id, deliveredVia: 'wake' }, { eventId: comment.id }],
      eventIds: [task.id, comment.id],
    })
  })

  test('is there also if nothing was cleared', () => {
    const { ack, plan } = written()
    expect(ack(BUILDER, right(plan)).record).toEqual({
      caller: BUILDER,
      pairs: [right(plan)],
      cleared: [],
      eventIds: [],
    })
  })

  test('read again from the log it clears the same, and the state before stays as it was', () => {
    const { state, log, recipientsOf, task, comment } = written()
    const before = pending(state())
    const decision = mailbox.applyAck(state(), BUILDER, [right(comment), wrong(task)], unknownWay)
    const after = pending(decision.next)
    const again = mailbox.fold(state(), log.appendRaw('ack', 'system', decision.record), recipientsOf)
    expect(pending(again)).toEqual(after)
    expect(waiting(again, BUILDER)).toEqual([task.id])
    decision.record.cleared.length = 0
    expect([pending(state()), pending(decision.next)]).toEqual([before, after])
  })

  test('an old one without a caller clears the event for everybody', () => {
    const { state, log, recipientsOf, comment } = written()
    const old = log.appendRaw('ack', 'system', { eventIds: [comment.id] })
    expect(pending(mailbox.fold(state(), old, recipientsOf)).some((p) => p.endsWith(` ${comment.id}`))).toBe(false)
  })

  test('a damaged one with a caller clears nothing, for anybody', () => {
    const { state, log, recipientsOf, comment } = written()
    for (const cleared of [undefined, 'not a list', [{ wrong: 'shape' }]]) {
      const damaged = log.appendRaw('ack', 'system', { eventIds: [comment.id], caller: SENSEI, cleared })
      expect(pending(mailbox.fold(state(), damaged, recipientsOf))).toEqual(pending(state()))
    }
  })
})

describe('the two views', () => {
  const ids = (state: MailboxState, agent: AgentName, now = 0) => ({
    summary: mailbox.summaryFor(state, agent, FACTS, now).map((line) => line.id),
    full: mailbox.fetchFor(state, agent, FACTS).map((fetched) => fetched.event.id),
  })

  test("both have the human's messages first, then the rest, each in the order of the log", () => {
    const d = dojo()
    const first = d.write(BUILDER, SENSEI)
    const hello = d.write(CHAT, SENSEI)
    const second = d.comment(ARCHITECT, SENSEI)
    const more = d.write(CHAT, SENSEI)
    const order = [hello.id, more.id, first.id, second.id]
    expect(ids(d.state(), SENSEI)).toEqual({ summary: order, full: order })
    expect(mailbox.countsFor(d.state(), SENSEI, FACTS)).toEqual({ blocking: 2, total: 4 })
    // The announcement goes by the log.
    expect(waiting(d.state(), SENSEI)).toEqual([first.id, hello.id, second.id, more.id])
  })

  test("what the human does isn't what the human says, and Jean's own words are nobody's", () => {
    const d = dojo()
    d.other('task-status', { from: 'todo', to: 'done', actor: CHAT }, SENSEI)
    d.write('infra', SENSEI)
    expect(mailbox.countsFor(d.state(), SENSEI, FACTS)).toEqual({ blocking: 0, total: 2 })
    const senders = mailbox.summaryFor(d.state(), SENSEI, FACTS, 0).map((line) => line.from)
    expect(senders).toEqual([undefined, undefined])
  })

  test('they show what is waiting at that moment, each reader their own, and change nothing', () => {
    const d = written()
    const before = pending(d.state())
    expect(ids(d.state(), SENSEI).full).toEqual([d.question.id, d.comment.id])
    expect(pending(d.state())).toEqual(before)
    d.ack(SENSEI, right(d.comment))
    expect(ids(d.state(), SENSEI)).toEqual({ summary: [d.question.id], full: [d.question.id] })
    expect(mailbox.countsFor(d.state(), SENSEI, FACTS).total).toBe(1)
    expect(ids(d.state(), BUILDER)).toEqual({ summary: [d.task.id, d.comment.id], full: [d.task.id, d.comment.id] })
  })

  test("a line of the summary has Jean's sentence whole and the start of somebody else's words", () => {
    const d = dojo()
    const long = `First line.\n\n  Second   line. ${'x'.repeat(100)}`
    const event = d.write(BUILDER, SENSEI, long)
    const exact = d.write(BUILDER, SENSEI, 'y'.repeat(80))
    const said = 'It says a lot. '.repeat(20)
    const facts = { ...FACTS, wordsOf: (e: StoredEvent) => ({ ...FACTS.wordsOf(e), text: said }) }
    const [first, second] = mailbox.summaryFor(d.state(), SENSEI, facts, d.clock.now() + 60_000)
    expect(first).toEqual({
      id: event.id,
      from: BUILDER,
      text: said,
      quote: `First line. Second line. ${'x'.repeat(55)}…`,
      ageMs: 60_000,
    })
    expect(second).toMatchObject({ id: exact.id, quote: 'y'.repeat(80) })
    // A clock that is behind the log.
    expect(mailbox.summaryFor(d.state(), SENSEI, facts, 0)[0]?.ageMs).toBe(0)
  })

  test('nobody else wrote anything: then there is no quote', () => {
    const d = dojo()
    d.other('disconnect', { agent: BUILDER }, SENSEI)
    expect(mailbox.summaryFor(d.state(), SENSEI, FACTS, 0)[0]).not.toHaveProperty('quote')
  })

  test('only the full view has the codes', () => {
    const { state, question } = written()
    const code = mailbox.codeFor(question)
    expect(mailbox.fetchFor(state(), SENSEI, FACTS)[0]).toEqual({ event: question, code })
    expect(JSON.stringify(mailbox.summaryFor(state(), SENSEI, FACTS, 0))).not.toContain(code)
  })

  test("certain ids: in the same order, and what isn't in the reader's mailbox is missing", () => {
    const d = dojo()
    const first = d.write(BUILDER, SENSEI)
    d.write(BUILDER, SENSEI)
    const hello = d.write(CHAT, SENSEI)
    const plan = d.write(SENSEI, ARCHITECT)
    const some = mailbox.select(d.state(), SENSEI, [first.id, plan.id, hello.id, 999], FACTS)
    expect(some.events.map((fetched) => fetched.event.id)).toEqual([hello.id, first.id])
    expect(some.missing).toEqual([plan.id, 999])
    expect(mailbox.select(d.state(), SENSEI, [first.id], FACTS).missing).toEqual([])
  })
})

describe('a long run with the real recipients', () => {
  test('150 made-up steps: after each the mailboxes are what the log says', () => {
    const rng = createRng(0xa2a2)
    const clock = createClock()
    const log = createLog(clock)
    const workers = ['red', 'blue', 'green', 'gold', 'slate']
    // Some answer everything, some leave most of it.
    const rates = [0.6, 0.5, 0.3, 0, 0]
    const cast = createCast([
      { name: SENSEI, role: 'sensei', behaviour: { kind: 'reliable' } },
      ...workers.map((name, i) => {
        const rate = rates[i] as number
        const behaviour = rate > 0 ? ({ kind: 'failing', rate } as const) : ({ kind: 'reliable' } as const)
        return { name, role: 'worker' as const, behaviour }
      }),
    ])
    const ctx = {
      orchestrator: SENSEI,
      subscribersOf: (id: number) => [workers[id % workers.length] as AgentName, SENSEI],
    }
    const recipientsOf = (event: StoredEvent) => resolution.resolve(event, ctx)
    const clearedPairsOf = (event: StoredEvent) => {
      const { caller, cleared } = event.data as { caller?: AgentName; cleared?: { eventId: number }[] }
      return event.type === 'ack'
        ? (cleared ?? []).map(({ eventId }) => ({ recipient: caller as AgentName, eventId }))
        : []
    }

    let state = mailbox.initial()
    const add = (event: StoredEvent) => {
      state = mailbox.fold(state, event, recipientsOf)
    }
    for (let i = 0; i < 150; i++) {
      clock.advance(1_000 + rng.int(60_000))
      const roll = rng.next()
      if (roll < 0.45) {
        const from = rng.pick([SENSEI, CHAT, ...workers])
        const to = rng.pick([SENSEI, ...workers].filter((name) => name !== from))
        add(log.append('send', `agent-${to}`, { agent: to, from, text: `m${i}`, queued: true }))
      } else if (roll < 0.65) {
        const agent = rng.pick([SENSEI, ...workers])
        const role = agent === SENSEI ? 'sensei' : 'worker'
        add(log.append('task-comment', `task-${rng.int(8)}`, { agent, role, text: `c${i}` }))
      } else {
        const actor = rng.pick(cast)
        const handled = actor.actsOn(mailbox.mailboxOf(state, actor.name), rng)
        if (handled.length === 0) continue
        const decision = mailbox.applyAck(state, actor.name, handled.map(right), unknownWay)
        state = decision.next
        log.appendRaw('ack', 'system', decision.record)
      }
    }

    const truth = replayCheck(log.events(), { resolution, ctx, clearedPairsOf })
    counted('events for more than one', truth.observedJointHolds)
    counted('cleared', truth.pairsCleared)
    expect(pending(state)).toEqual(truth.pending.map((pair) => `${pair.recipient} ${pair.eventId}`).sort())
    // The mailboxes differ, so one shown to the wrong agent would be noticed.
    const holders = [...new Set(truth.pending.map((pair) => pair.recipient))]
    counted('agents with mail at the end', holders.length, 3)
    assertNonCoincident(
      new Map(holders.map((name) => [name, waiting(state, name)])),
      mailbox.pendingPairs(state).map((pair) => pair.eventId),
    )
  })
})
