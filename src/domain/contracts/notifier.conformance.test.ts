/** Notifier conformance: when an agent is told about its mail. Nothing returns that
 *  state, so each test plays a stretch of time and looks at when it was told. */

import { describe, expect, test } from 'bun:test'
import { notifier } from '../notifier/index.ts'
import type { AgentNotifyFacts, NotifierConfig, NotifierState, RegistrationFact } from './notifier.ts'
import type { StoredEvent } from './vocabulary.ts'

const BUILDER = 'builder'
const ARCHITECT = 'architect'
const SENSEI = 'sensei'

const T0 = Date.parse('2026-03-04T09:00:00.000Z')
const CONFIG: NotifierConfig = { nudgeIntervalMs: 60_000, backoffMs: [120_000, 300_000, 600_000] }

const register = (agent: string): StoredEvent => ({
  id: 900,
  ts: new Date(T0).toISOString(),
  type: 'register',
  stream: `agent-${agent}`,
  data: { agent, role: 'worker', idle: true, queued: true },
})

/** The builder and its mail, in seconds from the start. The server looks every five
 *  seconds, and whenever mail arrives. */
function play(config = CONFIG) {
  let state: NotifierState = notifier.initial()
  let mail: { id: number; human: boolean }[] = []
  let lastCall: number | undefined
  let clock = 0
  const told: number[] = []
  const look = () => {
    const facts: AgentNotifyFacts = {
      name: BUILDER,
      pendingIds: mail.map((m) => m.id),
      blockingIds: mail.filter((m) => m.human).map((m) => m.id),
      ...(lastCall !== undefined && { lastActivityAt: T0 + lastCall * 1000 }),
    }
    const decision = notifier.decide(state, { now: T0 + clock * 1000, agents: [facts] }, config)
    state = decision.next
    for (const { to, ids } of decision.effects) {
      told.push(clock)
      state = notifier.applyOutcome(state, { kind: 'announced', agent: to, ids, accepted: true })
    }
  }
  const until = (at: number) => {
    while (clock + 5 < at) {
      clock += 5 - (clock % 5)
      look()
    }
    clock = at
  }
  const arrive = (at: number, id: number, human: boolean) => {
    until(at)
    mail = [...mail, { id, human }]
    look()
  }
  return {
    fromAgent: (at: number, id: number) => arrive(at, id, false),
    fromHuman: (at: number, id: number) => arrive(at, id, true),
    /** A call of the builder's, whose answer has the inbox line. */
    call: (at: number) => {
      until(at)
      lastCall = at
      state = notifier.applyOutcome(state, {
        kind: 'carried',
        agent: BUILDER,
        ids: mail.map((m) => m.id),
        via: 'piggyback',
      })
      look()
    },
    ack: (at: number, id: number) => {
      until(at)
      lastCall = at
      mail = mail.filter((m) => m.id !== id)
      look()
    },
    connect: (at: number) => {
      until(at)
      lastCall = undefined
      state = notifier.observeEvent(state, register(BUILDER))
      look()
    },
    /** When it was told, up to then. */
    toldUntil: (at: number) => {
      until(at)
      return told
    },
  }
}

describe('when an agent is told', () => {
  test('at once if it is quiet, then at growing intervals with no end', () => {
    const p = play()
    p.fromAgent(0, 1)
    expect(p.toldUntil(2_900)).toEqual([0, 120, 420, 1_020, 1_620, 2_220, 2_820])
  })

  test('not while it is making calls, but as soon as it is quiet', () => {
    const p = play()
    p.call(0)
    p.fromAgent(10, 1)
    for (const at of [40, 80, 120]) p.call(at)
    expect(p.toldUntil(250)).toEqual([180])
  })

  test('at once about mail from the human, also in the middle of its calls', () => {
    const p = play()
    p.call(0)
    p.fromHuman(1, 1)
    p.fromHuman(3, 2)
    expect(p.toldUntil(60)).toEqual([1, 3])
  })

  test("the human's message doesn't interrupt again when the agent goes on and leaves it", () => {
    const p = play()
    p.call(0)
    p.fromHuman(10, 1)
    for (let at = 20; at <= 600; at += 20) p.call(at)
    // Then it is quiet, so it is told again, from the start of the ladder.
    expect(p.toldUntil(1_100)).toEqual([10, 660, 780, 1_080])
  })

  test('mail from an agent is no reason to interrupt because older mail from the human is waiting', () => {
    const p = play()
    p.call(0)
    p.fromHuman(10, 1)
    p.fromAgent(20, 2)
    expect(p.toldUntil(180)).toEqual([10, 70])
  })

  test('new mail starts the ladder over', () => {
    const p = play()
    p.fromAgent(0, 1)
    p.fromAgent(700, 2)
    expect(p.toldUntil(1_200)).toEqual([0, 120, 420, 700, 820, 1_120])
  })

  test('its own call starts the ladder over, whatever the call', () => {
    const p = play()
    p.fromAgent(0, 1)
    p.call(500)
    expect(p.toldUntil(1_000)).toEqual([0, 120, 420, 560, 680, 980])
  })

  test('a burst brings one announcement at once and one for the rest', () => {
    const p = play()
    for (const id of [1, 2, 3, 4]) p.fromAgent(id, id)
    expect(p.toldUntil(180)).toEqual([1, 65])
  })

  test('nothing is told when nothing is waiting', () => {
    const p = play()
    expect(p.toldUntil(1_000)).toEqual([])
    p.fromAgent(1_000, 1)
    p.ack(1_050, 1)
    expect(p.toldUntil(3_000)).toEqual([1_000])
  })

  test("what it saw by a call of its own doesn't interrupt it, also if it was never told", () => {
    const facts = { name: BUILDER, pendingIds: [1], blockingIds: [1], lastActivityAt: T0 }
    const at = (state: NotifierState, seconds: number) =>
      notifier.decide(state, { now: T0 + seconds * 1000, agents: [facts] }, CONFIG).effects.length
    const start = notifier.initial()
    expect(at(start, 5)).toBe(1)
    const seen = notifier.applyOutcome(start, { kind: 'carried', agent: BUILDER, ids: [1], via: 'fetch' })
    expect([at(seen, 5), at(seen, 60)]).toEqual([0, 1])
  })
})

describe('a new session of the agent', () => {
  test('is told at once, since it was told nothing yet', () => {
    const p = play()
    p.call(0)
    p.fromHuman(10, 1)
    p.connect(20)
    expect(p.toldUntil(200)).toEqual([10, 20, 140])
  })

  test('changes nothing for the others', () => {
    const agents = [BUILDER, ARCHITECT].map((name) => ({ name, pendingIds: [1], blockingIds: [1] }))
    const at = (state: NotifierState, seconds: number) =>
      notifier.decide(state, { now: T0 + seconds * 1000, agents }, CONFIG)
    let state = at(notifier.initial(), 0).next
    for (const agent of [BUILDER, ARCHITECT]) {
      state = notifier.applyOutcome(state, { kind: 'announced', agent, ids: [1], accepted: true })
    }
    state = notifier.observeEvent(state, register(ARCHITECT))
    expect(at(state, 5).effects.map((e) => e.to)).toEqual([ARCHITECT])
  })
})

describe('what the announcement holds', () => {
  const facts = { name: BUILDER, pendingIds: [1, 2, 3], blockingIds: [2] }
  const decide = (over: Partial<AgentNotifyFacts> = {}) =>
    notifier.decide(notifier.initial(), { now: T0, agents: [{ ...facts, ...over }] }, CONFIG).effects

  test('everything that is waiting, and whether the human wrote some of it', () => {
    const all = { kind: 'announce', to: BUILDER, ids: [1, 2, 3], pendingCount: 3 }
    expect(decide()).toEqual([{ ...all, hasBlocking: true } as never])
    expect(decide({ blockingIds: [] })).toEqual([{ ...all, hasBlocking: false } as never])
  })
})

describe('what the server reports back', () => {
  const builder = { name: BUILDER, pendingIds: [1], blockingIds: [] }
  const at = (state: NotifierState, seconds: number, agents: AgentNotifyFacts[] = [builder]) =>
    notifier.decide(state, { now: T0 + seconds * 1000, agents }, CONFIG)
  const report = (state: NotifierState, accepted: boolean) =>
    notifier.applyOutcome(state, { kind: 'announced', agent: BUILDER, ids: [1], accepted })

  test("an announcement that didn't get through wasn't one: it is tried again at once", () => {
    const refused = report(at(notifier.initial(), 0).next, false)
    expect(at(refused, 5).effects).toHaveLength(1)
  })

  test('the same report twice counts once, and what was seen moves no clock by itself', () => {
    const told = report(at(notifier.initial(), 0).next, true)
    const seen = notifier.applyOutcome(told, { kind: 'carried', agent: BUILDER, ids: [1], via: 'fetch' })
    for (const state of [report(told, true), seen]) {
      expect([at(state, 115).effects.length, at(state, 120).effects.length]).toEqual([0, 1])
    }
  })

  test('a report that never came leads to one announcement too many, not to silence', () => {
    const second = at(at(notifier.initial(), 0).next, 5)
    expect(second.effects).toHaveLength(1)
    // The ladder goes from the later one.
    const reported = report(second.next, true)
    expect([at(reported, 120).effects.length, at(reported, 125).effects.length]).toEqual([0, 1])
  })

  test('each agent has a ladder of its own, and an unknown one changes nothing', () => {
    const architect = { name: ARCHITECT, pendingIds: [2], blockingIds: [], lastActivityAt: T0 }
    const told = report(at(notifier.initial(), 0, [builder, architect]).next, true)
    const stray = notifier.applyOutcome(told, { kind: 'announced', agent: 'nobody', ids: [1], accepted: true })
    expect(at(stray, 60, [builder, architect]).effects.map((e) => e.to)).toEqual([ARCHITECT])
  })
})

describe('the settings', () => {
  test('a ladder is refused if it is empty, shrinks, or has a step that is no time', () => {
    const refused = (backoffMs: number[], nudgeIntervalMs = 1) => {
      const checked = notifier.validateConfig({ nudgeIntervalMs, backoffMs })
      return checked.ok ? undefined : checked.refusal
    }
    expect(notifier.validateConfig(CONFIG)).toEqual({ ok: true })
    expect(refused([5, 5, 7])).toBeUndefined()
    expect(refused([])).toEqual({ kind: 'empty-ladder' })
    expect(refused([300, 500, 120])).toEqual({ kind: 'shrinking-ladder', at: 2 })
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(refused([bad]), String(bad)).toEqual({ kind: 'non-positive-interval' })
      expect(refused([1], bad), String(bad)).toEqual({ kind: 'non-positive-interval' })
    }
  })

  test('any other ladder is followed the same way', () => {
    const p = play({ nudgeIntervalMs: 10_000, backoffMs: [20_000, 20_000, 50_000] })
    p.fromAgent(0, 1)
    expect(p.toldUntil(200)).toEqual([0, 20, 40, 90, 140, 190])
  })
})

describe('the greeting', () => {
  const connects = (over: Partial<RegistrationFact> = {}) =>
    notifier.greetOnRegistration({ name: SENSEI, role: 'sensei', hasGreeting: false, ...over })

  test('is for the sensei each time it connects, unless an earlier one is waiting', () => {
    expect(connects()).toEqual({ kind: 'greet', to: SENSEI })
    expect(connects({ hasGreeting: true })).toBeUndefined()
    expect(connects({ name: BUILDER, role: 'worker' })).toBeUndefined()
  })
})
